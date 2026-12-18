import express from 'express';
import crypto from 'node:crypto';
import { quote } from './plans.js';
import { mapStatus } from './midtrans.js';

// Pilihan metode di halaman -> kanal yang ditampilkan Snap
export const METHODS = {
  qris: ['other_qris'],
  va: ['bca_va', 'bni_va', 'bri_va', 'permata_va', 'cimb_va', 'echannel'],
  ew: ['gopay', 'shopeepay'],
};
const COOKIE = 'qrcod_id';
const ID_RE = /^[0-9a-f-]{36}$/;

export function createApp({ store, midtrans, clientKey, isProduction = false, publicDir, appUrl = 'http://localhost:3000', now = () => new Date() }) {
  const D = store.data;
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  app.use((req, res, next) => {
    res.set({ 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'same-origin' });
    next();
  });
  app.use(express.json({ limit: '64kb' }));

  const secure = appUrl.startsWith('https://');
  const cookieId = req => {
    for (const part of (req.headers.cookie || '').split(';')) {
      const [k, v] = part.trim().split('=');
      if (k === COOKIE) return v;
    }
  };

  // Akun anonim per browser (cookie). Ganti dengan login sungguhan bila perlu.
  function account(req, res) {
    let id = cookieId(req);
    if (!id || !ID_RE.test(id) || !D.accounts[id]) {
      id = crypto.randomUUID();
      D.accounts[id] = { id, plan: 'free', planUntil: null, createdAt: now().toISOString() };
      res.cookie(COOKIE, id, { httpOnly: true, sameSite: 'lax', secure, maxAge: 365 * 864e5, path: '/' });
      store.persist();
    }
    return D.accounts[id];
  }

  const active = a => a.plan !== 'free' && a.planUntil && Date.parse(a.planUntil) > now().getTime();
  const me = a => (active(a) ? { plan: a.plan, planUntil: a.planUntil } : { plan: 'free', planUntil: null });

  function activate(order) {
    const a = D.accounts[order.accountId];
    if (!a) return;
    // Perpanjang paket yang sama; paket berbeda mulai dari sekarang.
    const until = new Date(active(a) && a.plan === order.plan ? a.planUntil : now());
    until.setMonth(until.getMonth() + order.months);
    a.plan = order.plan;
    a.planUntil = until.toISOString();
    a.lastOrderId = order.id;
    order.appliedAt = now().toISOString();
  }

  function apply(order, n) {
    const status = mapStatus(n);
    if (!status) return;
    if (Math.round(Number(n.gross_amount)) !== order.total) {
      order.flag = 'amount_mismatch';
      console.warn(`[midtrans] jumlah tidak cocok untuk ${order.id}: ${n.gross_amount} != ${order.total}`);
      return;
    }
    if (order.status === 'paid' && status !== 'refunded') return; // jangan turunkan status lunas
    order.status = status;
    order.midtransStatus = n.transaction_status;
    order.paymentType = n.payment_type ?? order.paymentType ?? null;
    order.updatedAt = now().toISOString();
    if (status === 'paid' && !order.appliedAt) activate(order);
    if (status === 'refunded') {
      const a = D.accounts[order.accountId];
      if (a && a.lastOrderId === order.id) Object.assign(a, { plan: 'free', planUntil: null });
    }
  }

  app.get('/api/config', (req, res) =>
    res.json({
      clientKey,
      isProduction,
      snapUrl: (isProduction ? 'https://app.midtrans.com' : 'https://app.sandbox.midtrans.com') + '/snap/snap.js',
    }),
  );

  app.get('/api/me', (req, res) => res.json(me(account(req, res))));

  app.get('/api/quote', (req, res) => {
    const q = quote(req.query.plan, req.query.cycle);
    if (!q) return res.status(400).json({ error: 'Paket atau siklus tidak valid' });
    res.json(q);
  });

  app.post('/api/checkout', async (req, res) => {
    const a = account(req, res);
    const { plan, cycle, method = 'qris' } = req.body ?? {};
    const q = quote(plan, cycle);
    if (!q || !Object.hasOwn(METHODS, method)) return res.status(400).json({ error: 'Permintaan tidak valid' });

    const id = `QRCOD-${Date.now().toString(36)}-${crypto.randomBytes(4).toString('hex')}`.toUpperCase();
    const order = { id, accountId: a.id, plan, cycle, months: q.months, total: q.total, method, status: 'pending', createdAt: now().toISOString() };
    D.orders[id] = order;
    try {
      const snap = await midtrans.createSnap({
        transaction_details: { order_id: id, gross_amount: q.total },
        item_details: [
          { id: `${plan}-${cycle}`, name: `QRCOD ${q.name} ${q.months} bulan`, price: q.sub, quantity: 1 },
          { id: 'ppn', name: 'PPN 11%', price: q.tax, quantity: 1 },
        ],
        enabled_payments: METHODS[method],
        callbacks: { finish: appUrl.replace(/\/$/, '') + '/' },
        expiry: { unit: 'minutes', duration: 60 },
      });
      order.snapToken = snap.token;
      await store.persist();
      res.json({ orderId: id, token: snap.token, redirectUrl: snap.redirect_url, total: q.total });
    } catch (e) {
      order.status = 'failed';
      order.error = e.message;
      await store.persist();
      console.error('[checkout]', e.message);
      res.status(502).json({ error: 'Gagal membuat transaksi Midtrans' });
    }
  });

  // Notification URL di dashboard Midtrans: https://domain-anda/api/midtrans/notification
  app.post('/api/midtrans/notification', async (req, res) => {
    const n = req.body;
    if (!midtrans.verify(n)) return res.status(403).json({ error: 'invalid signature' });
    const order = D.orders[n.order_id];
    if (!order) return res.json({ ok: true, ignored: true }); // mis. notifikasi uji dari dashboard
    apply(order, n);
    await store.persist();
    res.json({ ok: true });
  });

  app.get('/api/orders/:id', async (req, res) => {
    const a = account(req, res);
    const o = Object.hasOwn(D.orders, req.params.id) ? D.orders[req.params.id] : null;
    if (!o || o.accountId !== a.id) return res.status(404).json({ error: 'Pesanan tidak ditemukan' });
    // Cadangan bila webhook belum sampai (mis. saat uji di localhost): tanya Midtrans langsung, maks. tiap 5 detik.
    if (req.query.refresh && o.status === 'pending' && o.snapToken) {
      const last = o.checkedAt ? Date.parse(o.checkedAt) : 0;
      if (now().getTime() - last >= 5000) {
        o.checkedAt = now().toISOString();
        try {
          apply(o, await midtrans.status(o.id));
        } catch (e) {
          if (e.status !== 404) console.warn('[status]', e.message);
        }
        await store.persist();
      }
    }
    const m = me(D.accounts[o.accountId]);
    res.json({ orderId: o.id, status: o.status, plan: o.plan, cycle: o.cycle, total: o.total, paymentType: o.paymentType ?? null, accountPlan: m.plan, planUntil: m.planUntil });
  });

  if (publicDir) app.use(express.static(publicDir));

  app.use((err, req, res, next) => {
    if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'JSON tidak valid' });
    console.error(err);
    res.status(500).json({ error: 'Kesalahan server' });
  });

  return app;
}
