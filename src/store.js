// Penyimpanan sederhana berbasis file JSON. Cukup untuk satu server;
// ganti dengan database (mis. PostgreSQL) bila trafik sudah besar.
import fs from 'node:fs/promises';
import path from 'node:path';

export async function openStore(file) {
  let data = { accounts: {}, orders: {} };
  if (file) {
    await fs.mkdir(path.dirname(file), { recursive: true });
    try {
      data = JSON.parse(await fs.readFile(file, 'utf8'));
    } catch (e) {
      if (e.code !== 'ENOENT') throw e;
    }
  }
  let chain = Promise.resolve();
  const persist = () => {
    if (!file) return chain;
    chain = chain.then(async () => {
      const tmp = file + '.tmp';
      await fs.writeFile(tmp, JSON.stringify(data, null, 2));
      await fs.rename(tmp, file);
    });
    return chain;
  };
  return { data, persist };
}
