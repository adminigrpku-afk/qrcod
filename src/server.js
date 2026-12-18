import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openStore } from './store.js';
import { createApp } from './app.js';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const envFile = path.join(root, '.env');
if (fs.existsSync(envFile)) process.loadEnvFile(envFile);
const env = process.env;

const seller = {
  name: env.BUSINESS_NAME || 'QRCOD',
  address: env.BUSINESS_ADDRESS || '',
  email: env.BUSINESS_EMAIL || '',
  bank: env.BANK_NAME || 'BCA',
  account: env.BANK_ACCOUNT || '0000000000',
  holder: env.BANK_HOLDER || 'Nama pemilik rekening',
};
if (!env.BANK_ACCOUNT) console.warn('Peringatan: BANK_ACCOUNT belum diisi di .env, invoice memakai nomor rekening contoh.');
if (!env.ADMIN_PASSWORD) console.warn('Peringatan: ADMIN_PASSWORD belum diisi, halaman /admin tidak bisa dipakai.');

const port = Number(env.PORT) || 3000;
const appUrl = env.APP_URL || `http://localhost:${port}`;
const store = await openStore(path.resolve(root, env.DATA_FILE || 'data/db.json'));
const app = createApp({ store, seller, adminPassword: env.ADMIN_PASSWORD, appUrl, publicDir: path.join(root, 'public') });

app.listen(port, () => {
  console.log(`QRCOD jalan di ${appUrl}`);
  console.log(`Halaman admin: ${appUrl}/admin`);
});
