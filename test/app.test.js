import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import crypto from 'node:crypto';
import { createApp } from '../src/app.js';
import { midtransClient } from '../src/midtrans.js';
import { openStore } from '../src/store.js';

const KEY = 'SB-Mid-server-test';
const sign = (id, code, amt) => crypto.createHash('sha512').update(`${id}${code}${amt}${KEY}`).digest('hex');
const notif = (id, amt, status = 'settlement', extra = {}) => ({
  order_id: id, status_code: '200', gross_amount: amt, transaction_status: status,
  payment_type: 'qris', signature_key: sign(id, '200', amt), ...extra,
});

// Server tiruan Midtrans
const mock = { snapCalls: [], statusBody: null };
let mockSrv, appSrv, base, clock;

before(async () => {
  mockSrv = http.createServer((req, res) => {
    let body = '';
    req.on('data', c => (body += c));
    req.on('end', () => {
      res.setHeader('Content-Type', 'application/json');
      if (req.url === '/snap/v1/transactions') {
        mock.snapCalls.push({ auth: req.headers.authorization, body: JSON.parse(body) });
        return res.end(JSON.stringify({ token: 'tok-' + mock.snapCalls.length, redirect_url: 'https://x/redirect' }));
      }
      if (req.url.startsWith('/v2/')) return res.end(JSON.stringify(mock.statusBody));
      res.statusCode = 404; res.end('{}');
    });
  });
  await new Promise(r => mockSrv.listen(0, r));
  const m = `http://127.0.0.1:${mockSrv.address().port}`;
  clock = new Date('2026-12-18T10:00:00Z');
  const store = await openStore(null);
  const app = createApp({
    store, clientKey: 'SB-Mid-client-test',
    midtrans: midtransClient({ serverKey: KEY, snapBase: m, apiBase: m }),
    now: () => new Date(clock),
  });
  appSrv = app.listen(0);
  await new Promise(r => appSrv.once('listening', r));
  base = `http://127.0.0.1:${appSrv.address().port}`;
});
after(() => { appSrv.close(); mockSrv.close(); });

function client() {
  let cookie = '';
  return async (path, opt = {}) => {
    const r = await fetch(base + path, { ...opt, headers: { 'Content-Type': 'application/json', cookie, ...opt.headers } });
    const sc = r.headers.get('set-cookie');
    if (sc) cookie = sc.split(';')[0];
    return { status: r.status, body: await r.json() };
  };
}
const post = (c, path, data) => c(path, { method: 'POST', body: JSON.stringify(data) });

test('harga dihitung di server, input salah ditolak', async () => {
  const c = client();
  assert.deepEqual((await c('/api/quote?plan=pro&cycle=m')).body.total, 54390);
  assert.equal((await c('/api/quote?plan=biz&cycle=y')).body.total, 119000 * 12 + Math.round(119000 * 12 * 0.11));
  assert.equal((await c('/api/quote?plan=__proto__&cycle=m')).status, 400);
  assert.equal((await post(c, '/api/checkout', { plan: 'pro', cycle: 'm', total: 1 , method: 'bitcoin'})).status, 400);
});

test('checkout mengirim jumlah & kanal yang benar ke Midtrans', async () => {
  const c = client();
  const r = await post(c, '/api/checkout', { plan: 'pro', cycle: 'm', method: 'va', total: 1 });
  assert.equal(r.status, 200);
  assert.match(r.body.token, /^tok-/);
  const call = mock.snapCalls.at(-1);
  assert.equal(call.auth, 'Basic ' + Buffer.from(KEY + ':').toString('base64'));
  assert.equal(call.body.transaction_details.gross_amount, 54390);
  assert.equal(call.body.item_details.reduce((a, i) => a + i.price * i.quantity, 0), 54390);
  assert.ok(call.body.enabled_payments.includes('bca_va'));
  assert.ok(call.body.transaction_details.order_id.length <= 50);
});

test('webhook: tanda tangan palsu & jumlah salah ditolak, yang sah mengaktifkan paket sekali saja', async () => {
  const c = client();
  const { body: o } = await post(c, '/api/checkout', { plan: 'pro', cycle: 'm', method: 'qris' });
  const hook = n => post(client(), '/api/midtrans/notification', n);

  assert.equal((await hook({ ...notif(o.orderId, '54390.00'), signature_key: 'x'.repeat(128) })).status, 403);
  await hook(notif(o.orderId, '1.00'));
  assert.equal((await c('/api/me')).body.plan, 'free');

  assert.equal((await hook(notif(o.orderId, '54390.00'))).status, 200);
  const me = (await c('/api/me')).body;
  assert.equal(me.plan, 'pro');
  assert.equal(me.planUntil, '2027-01-18T10:00:00.000Z');

  await hook(notif(o.orderId, '54390.00')); // dikirim ulang oleh Midtrans
  await hook(notif(o.orderId, '54390.00', 'expire')); // tidak boleh menurunkan status lunas
  assert.equal((await c('/api/me')).body.planUntil, '2027-01-18T10:00:00.000Z');
  assert.equal((await c(`/api/orders/${o.orderId}`)).body.status, 'paid');

  assert.equal((await hook(notif('ORDER-TIDAK-ADA', '10000.00'))).status, 200);
});

test('pesanan orang lain tidak bisa dilihat; cek status langsung ke Midtrans', async () => {
  const c = client();
  const { body: o } = await post(c, '/api/checkout', { plan: 'biz', cycle: 'm', method: 'ew' });
  assert.equal((await client()(`/api/orders/${o.orderId}`)).status, 404);

  mock.statusBody = { ...notif(o.orderId, '165390.00'), payment_type: 'gopay' };
  const r = (await c(`/api/orders/${o.orderId}?refresh=1`)).body;
  assert.equal(r.status, 'paid');
  assert.equal(r.accountPlan, 'biz');
});

test('paket kedaluwarsa kembali ke gratis', async () => {
  const c = client();
  const { body: o } = await post(c, '/api/checkout', { plan: 'pro', cycle: 'm', method: 'qris' });
  await post(client(), '/api/midtrans/notification', notif(o.orderId, '54390.00'));
  assert.equal((await c('/api/me')).body.plan, 'pro');
  clock = new Date('2027-03-01T00:00:00Z');
  assert.equal((await c('/api/me')).body.plan, 'free');
  clock = new Date('2026-12-18T10:00:00Z');
});
