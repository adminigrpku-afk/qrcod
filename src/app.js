import express from 'express';
import crypto from 'node:crypto';
import { quote } from './plans.js';
import { invoicePdf } from './invoice-pdf.js';

const COOKIE = 'qrcod_id';
const ADMIN_COOKIE = 'qrcod_admin';
const ID_RE = /^[0-9a-f-]{36}$/;
const DUE_DAYS = 3;

export function createApp({ store, seller, adminPassword, publicDir, appUrl = 'http://localhost:3000', now = () => new Date() }) {
  const D = store.data;
  D.accounts ??= {};
  D.invoices ??= {};
  D.seq ??= {};
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  app.use((req, res, next) => {
    res.set({ 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'same-origin' });
    next();
  });
  app.use(express.json({ limit: '64kb' }));

  const secure = appUrl.startsWith('https://');
  const cookieOpts = { httpOnly: true, sameSite: 'lax', secure, path: '/' };
  const cookies = req =>
    Object.fromEntries((req.headers.cookie || '').split(';').map(p => p.trim().split('=')).filter(p => p.length === 2));

  // Akun anonim per browser (cookie). Ganti dengan login sungguhan bila perlu.
  function account(req, res) {
    let id = cookies(req)[COOKIE];
    if (!id || !ID_RE.test(id) || !D.accounts[id]) {
      id = crypto.randomUUID();
      D.accounts[id] = { id, plan: 'free', planUntil: null, createdAt: now().toISOString() };
      res.cookie(COOKIE, id, { ...cookieOpts, maxAge: 365 * 864e5 });
      store.persist();
    }
    return D.accounts[id];
  }

  const active = a => a.plan !== 'free' && a.planUntil && Date.parse(a.planUntil) > now().getTime();
  const me = a => (active(a) ? { plan: a.plan, planUntil: a.planUntil } : { plan: 'free', planUntil: null });

  function activate(inv) {
    const a = D.accounts[inv.accountId];
    if (!a || inv.appliedAt) return;
    const until = new Date(active(a) && a.plan === inv.plan ? a.planUntil : now());
    until.setMonth(until.getMonth() + inv.months);
    Object.assign(a, { plan: inv.plan, planUntil: until.toISOString(), lastInvoiceId: inv.id });
    inv.appliedAt = now().toISOString();
  }

  // Invoice yang lewat jatuh tempo dan belum dibayar otomatis batal.
  function refresh(inv) {
    if (inv.status === 'unpaid' && Date.parse(inv.dueAt) < now().getTime()) inv.status = 'cancelled';
    return inv;
  }

  const pub = inv => {
    refresh(inv);
    const { accountId, appliedAt, ...rest } = inv;
    return rest;
  };

  function nextNumber() {
    const d = now();
    const ym = `${d.getFullYear()}/${String(d.getMonth() + 1).padStart(2, '0')}`;
    D.seq[ym] = (D.seq[ym] || 0) + 1;
    return `INV/QRCOD/${ym}/${String(D.seq[ym]).padStart(4, '0')}`;
  }

  const findInv = id => (typeof id === 'string' && Object.hasOwn(D.invoices, id) ? D.invoices[id] : null);

  // ---- Admin ----
  const adminTokens = new Set();
  const fails = new Map(); // ip -> {n, until}
  const isAdmin = req => adminTokens.has(cookies(req)[ADMIN_COOKIE]);
  const needAdmin = (req, res, next) => (isAdmin(req) ? next() : res.status(401).json({ error: 'Perlu login admin' }));
  const hash = s => crypto.createHash('sha256').update(String(s)).digest();

  // ---- Endpoint publik ----
  app.get('/api/config', (req, res) =>
    res.json({ seller: { name: seller.name, bank: seller.bank, account: seller.account, holder: seller.holder }, dueDays: DUE_DAYS }),
  );

  app.get('/api/me', (req, res) => res.json(me(account(req, res))));

  app.get('/api/quote', (req, res) => {
    const q = quote(req.query.plan, req.query.cycle);
    if (!q) return res.status(400).json({ error: 'Paket atau siklus tidak valid' });
    res.json(q);
  });

  app.post('/api/invoices', async (req, res) => {
    const a = account(req, res);
    const { plan, cycle, name, email } = req.body ?? {};
    const q = quote(plan, cycle);
    const nm = typeof name === 'string' ? name.trim().slice(0, 80) : '';
    const em = typeof email === 'string' ? email.trim().slice(0, 120) : '';
    if (!q) return res.status(400).json({ error: 'Paket tidak valid' });
    if (!nm || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(em)) return res.status(400).json({ error: 'Isi nama dan email yang valid' });

    // Satu invoice terbuka per akun: batalkan yang lama.
    for (const i of Object.values(D.invoices)) if (i.accountId === a.id && i.status === 'unpaid') i.status = 'cancelled';

    const created = now();
    const inv = {
      id: crypto.randomBytes(12).toString('hex'),
      number: nextNumber(),
      accountId: a.id,
      plan, cycle, months: q.months,
      buyer: { name: nm, email: em },
      items: [
        { name: `Paket QRCOD ${q.name} (${q.months} bulan)`, amount: q.sub },
        { name: 'PPN 11%', amount: q.tax },
      ],
      total: q.total,
      status: 'unpaid',
      createdAt: created.toISOString(),
      dueAt: new Date(created.getTime() + DUE_DAYS * 864e5).toISOString(),
    };
    D.invoices[inv.id] = inv;
    await store.persist();
    res.status(201).json(pub(inv));
  });

  app.get('/api/invoices', (req, res) => {
    const a = account(req, res);
    res.json(Object.values(D.invoices).filter(i => i.accountId === a.id).map(pub).reverse());
  });

  const ownInv = (req, res) => {
    const a = account(req, res);
    const inv = findInv(req.params.id);
    return inv && (inv.accountId === a.id || isAdmin(req)) ? inv : null;
  };

  app.get('/api/invoices/:id', (req, res) => {
    const inv = ownInv(req, res);
    if (!inv) return res.status(404).json({ error: 'Invoice tidak ditemukan' });
    res.json({ ...pub(inv), account: me(D.accounts[inv.accountId]) });
  });

  app.get('/api/invoices/:id/pdf', (req, res) => {
    const inv = ownInv(req, res);
    if (!inv) return res.status(404).json({ error: 'Invoice tidak ditemukan' });
    refresh(inv);
    res.set({
      'Content-Type': 'application/pdf',
      'Content-Disposition': `${req.query.download ? 'attachment' : 'inline'}; filename="${inv.number.replace(/\//g, '-')}.pdf"`,
    });
    invoicePdf(inv, seller).pipe(res);
  });

  // Pembeli menandai "sudah transfer"; admin yang memverifikasi.
  app.post('/api/invoices/:id/confirm', async (req, res) => {
    const inv = ownInv(req, res);
    if (!inv) return res.status(404).json({ error: 'Invoice tidak ditemukan' });
    refresh(inv);
    if (inv.status !== 'unpaid') return res.status(409).json({ error: 'Invoice ini tidak menunggu pembayaran' });
    const note = typeof req.body?.note === 'string' ? req.body.note.trim().slice(0, 200) : '';
    Object.assign(inv, { status: 'awaiting', confirmNote: note, confirmedAt: now().toISOString() });
    await store.persist();
    res.json(pub(inv));
  });

  // ---- Endpoint admin ----
  app.post('/api/admin/login', (req, res) => {
    if (!adminPassword) return res.status(503).json({ error: 'ADMIN_PASSWORD belum diatur di .env' });
    const ip = req.ip;
    const f = fails.get(ip);
    if (f && f.n >= 5 && f.until > Date.now()) return res.status(429).json({ error: 'Terlalu banyak percobaan. Coba lagi 15 menit lagi.' });
    if (!crypto.timingSafeEqual(hash(req.body?.password ?? ''), hash(adminPassword))) {
      const n = (f && f.until > Date.now() ? f.n : 0) + 1;
      fails.set(ip, { n, until: Date.now() + 15 * 60e3 });
      return res.status(401).json({ error: 'Kata sandi salah' });
    }
    fails.delete(ip);
    const t = crypto.randomBytes(24).toString('hex');
    adminTokens.add(t);
    res.cookie(ADMIN_COOKIE, t, { ...cookieOpts, sameSite: 'strict', maxAge: 12 * 3600e3 });
    res.json({ ok: true });
  });

  app.post('/api/admin/logout', (req, res) => {
    adminTokens.delete(cookies(req)[ADMIN_COOKIE]);
    res.clearCookie(ADMIN_COOKIE, { path: '/' });
    res.json({ ok: true });
  });

  app.get('/api/admin/invoices', needAdmin, (req, res) => {
    const list = Object.values(D.invoices).map(i => ({ ...pub(i), accountPlan: me(D.accounts[i.accountId]).plan }));
    list.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    res.json(list);
  });

  app.post('/api/admin/invoices/:id/:action', needAdmin, async (req, res) => {
    const inv = findInv(req.params.id);
    if (!inv) return res.status(404).json({ error: 'Invoice tidak ditemukan' });
    const { action } = req.params;
    if (action === 'paid') {
      if (inv.status === 'paid') return res.json(pub(inv));
      Object.assign(inv, { status: 'paid', paidAt: now().toISOString() });
      activate(inv);
    } else if (action === 'cancel') {
      if (inv.status === 'paid') return res.status(409).json({ error: 'Invoice lunas tidak bisa dibatalkan' });
      inv.status = 'cancelled';
    } else return res.status(400).json({ error: 'Aksi tidak dikenal' });
    await store.persist();
    res.json(pub(inv));
  });

  if (publicDir) app.use(express.static(publicDir, { extensions: ['html'] }));

  app.use((err, req, res, next) => {
    if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'JSON tidak valid' });
    console.error(err);
    res.status(500).json({ error: 'Kesalahan server' });
  });

  return app;
}
