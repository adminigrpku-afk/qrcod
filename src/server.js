import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openStore } from './store.js';
import { midtransClient } from './midtrans.js';
import { createApp } from './app.js';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const envFile = path.join(root, '.env');
if (fs.existsSync(envFile)) process.loadEnvFile(envFile);
const env = process.env;

for (const k of ['MIDTRANS_SERVER_KEY', 'MIDTRANS_CLIENT_KEY']) {
  if (!env[k]) {
    console.error(`${k} belum diisi. Salin .env.example menjadi .env lalu isi key dari dashboard Midtrans.`);
    process.exit(1);
  }
}
const isProduction = env.MIDTRANS_IS_PRODUCTION === 'true';
if (isProduction === env.MIDTRANS_SERVER_KEY.startsWith('SB-')) {
  console.warn('Peringatan: MIDTRANS_IS_PRODUCTION tidak cocok dengan jenis server key (key sandbox berawalan SB-).');
}

const port = Number(env.PORT) || 3000;
const appUrl = env.APP_URL || `http://localhost:${port}`;
const store = await openStore(path.resolve(root, env.DATA_FILE || 'data/db.json'));
const midtrans = midtransClient({ serverKey: env.MIDTRANS_SERVER_KEY, isProduction });
const app = createApp({ store, midtrans, clientKey: env.MIDTRANS_CLIENT_KEY, isProduction, appUrl, publicDir: path.join(root, 'public') });

app.listen(port, () => console.log(`QRCOD jalan di ${appUrl} (Midtrans ${isProduction ? 'PRODUKSI' : 'sandbox'})`));
