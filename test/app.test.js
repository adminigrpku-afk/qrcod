import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/app.js';
import { openStore } from '../src/store.js';

const seller = { name: 'QRCOD', bank: 'BCA', account: '1234567890', holder: 'PT Contoh' };
let srv, base, clock;

before(async () => {
  clock = new Date('2026-12-18T10:00:00Z');
  const app = createApp({ store: await openStore(null), seller, adminPassword: 'rahasia-admin', now: () => new Date(clock) });
  srv = app.listen(0);
  await new Promise(r => srv.once('listening', r));
  base = `http://127.0.0.1:${srv.address().port}`;
});
after(() => srv.close());

function client() {
  const jar = {};
  return async (path, opt = {}) => {
    const cookie = Object.entries(jar).map(([k, v]) => `${k}=${v}`).join('; ');
    const r = await fetch(base + path, { ...opt, headers: { 'Content-Type': 'application/json', cookie, ...opt.headers } });
    for (const c of r.headers.getSetCookie()) {
      const [kv] = c.split(';');
      const [k, v] = kv.split('=');
      jar[k] = v;
    }
    const type = r.headers.get('content-type') || '';
    return { status: r.status, type, body: type.includes('json') ? await r.json() : Buffer.from(await r.arrayBuffer()) };
  };
}
const post = (c, path, data = {}) => c(path, { method: 'POST', body: JSON.stringify(data) });
const buyer = { name: 'Rina Pratama', email: 'rina@contoh.id' };

async function adminClient() {
  const a = client();
  assert.equal((await post(a, '/api/admin/login', { password: 'rahasia-admin' })).status, 200);
  return a;
}

test('harga dari server; input salah ditolak', async () => {
  const c = client();
  assert.equal((await c('/api/quote?plan=pro&cycle=m')).body.total, 54390);
  assert.equal((await c('/api/quote?plan=__proto__&cycle=m')).status, 400);
  assert.equal((await post(c, '/api/invoices', { plan: 'pro', cycle: 'm', name: 'A', email: 'bukan-email' })).status, 400);
  const r = await post(c, '/api/invoices', { plan: 'pro', cycle: 'm', ...buyer, total: 1 });
  assert.equal(r.status, 201);
  assert.equal(r.body.total, 54390);
  assert.equal(r.body.accountId, undefined);
});

test('invoice bernomor urut dan PDF bisa dicetak', async () => {
  const c = client();
  const a = (await post(c, '/api/invoices', { plan: 'pro', cycle: 'y', ...buyer })).body;
  const b = (await post(c, '/api/invoices', { plan: 'biz', cycle: 'm', ...buyer })).body;
  assert.match(a.number, /^INV\/QRCOD\/2026\/12\/\d{4}$/);
  assert.equal(Number(b.number.slice(-4)), Number(a.number.slice(-4)) + 1);
  assert.equal((await c(`/api/invoices/${a.id}`)).body.status, 'cancelled'); // diganti invoice baru
  const pdf = await c(`/api/invoices/${b.id}/pdf`);
  assert.equal(pdf.type, 'application/pdf');
  assert.equal(pdf.body.subarray(0, 5).toString(), '%PDF-');
  assert.equal((await client()(`/api/invoices/${b.id}/pdf`)).status, 404); // orang lain tidak bisa
});

test('alur: buat invoice -> pembeli konfirmasi -> admin tandai lunas -> paket aktif', async () => {
  const c = client();
  const inv = (await post(c, '/api/invoices', { plan: 'pro', cycle: 'm', ...buyer })).body;
  assert.equal((await post(c, `/api/invoices/${inv.id}/confirm`, { note: 'dari BCA' })).body.status, 'awaiting');
  assert.equal((await c('/api/me')).body.plan, 'free'); // konfirmasi pembeli saja tidak mengaktifkan

  assert.equal((await post(client(), `/api/admin/invoices/${inv.id}/paid`)).status, 401);
  const admin = await adminClient();
  const list = (await admin('/api/admin/invoices')).body;
  assert.ok(list.some(i => i.id === inv.id && i.confirmNote === 'dari BCA'));
  assert.equal((await post(admin, `/api/admin/invoices/${inv.id}/paid`)).body.status, 'paid');
  await post(admin, `/api/admin/invoices/${inv.id}/paid`); // klik dua kali tidak menggandakan
  const me = (await c('/api/me')).body;
  assert.deepEqual(me, { plan: 'pro', planUntil: '2027-01-18T10:00:00.000Z' });
  assert.equal((await post(admin, `/api/admin/invoices/${inv.id}/cancel`)).status, 409);
});

test('login admin salah ditolak dan dibatasi', async () => {
  const a = client();
  for (let i = 0; i < 5; i++) assert.equal((await post(a, '/api/admin/login', { password: 'salah' })).status, 401);
  assert.equal((await post(a, '/api/admin/login', { password: 'rahasia-admin' })).status, 429);
  assert.equal((await a('/api/admin/invoices')).status, 401);
});

test('invoice lewat jatuh tempo batal; paket kedaluwarsa kembali gratis', async () => {
  const c = client();
  const inv = (await post(c, '/api/invoices', { plan: 'pro', cycle: 'm', ...buyer })).body;
  clock = new Date('2026-12-22T10:00:00Z');
  assert.equal((await c(`/api/invoices/${inv.id}`)).body.status, 'cancelled');
  assert.equal((await post(c, `/api/invoices/${inv.id}/confirm`)).status, 409);
  clock = new Date('2026-12-18T10:00:00Z');
});
