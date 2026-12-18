# QRCOD: backend pembayaran Midtrans

Server Node.js (Express) yang menyajikan dashboard QRCOD dan memproses pembayaran paket Pro/Bisnis lewat **Midtrans Snap** (QRIS, virtual account, GoPay, ShopeePay).

## Cara menjalankan (sandbox)

1. Butuh Node.js 20.12 atau lebih baru.
2. Daftar di https://dashboard.sandbox.midtrans.com, lalu buka **Settings → Access Keys**.
3. Salin `.env.example` menjadi `.env`, lalu isi `MIDTRANS_SERVER_KEY` dan `MIDTRANS_CLIENT_KEY`.
4. Jalankan:
   ```bash
   npm install
   npm start
   ```
5. Buka http://localhost:3000, pilih paket, lalu klik **Bayar**.
6. Bayar pakai simulator sandbox: https://simulator.sandbox.midtrans.com (pilih QRIS atau VA bank, tempel kode/nomor dari jendela Snap).

Di localhost, Midtrans tidak bisa mengirim webhook ke komputer Anda. Halaman tetap tahu pembayaran berhasil karena server menanyakan status langsung ke Midtrans (tombol **Cek sekarang** atau otomatis tiap 3 detik).

## Webhook (wajib saat online)

Di dashboard Midtrans: **Settings → Payment → Notification URL**, isi:

```
https://domain-anda.com/api/midtrans/notification
```

Setiap notifikasi diperiksa tanda tangannya (SHA-512 dengan server key) dan jumlahnya dicocokkan dengan pesanan. Notifikasi yang sama boleh datang berkali-kali; paket hanya diaktifkan sekali.

## Alur

```
Browser ── POST /api/checkout ──▶ Server ── buat transaksi ──▶ Midtrans Snap
   ◀── token ──────────────────────┘
Browser ── snap.pay(token) ──▶ jendela bayar Midtrans
Midtrans ── POST /api/midtrans/notification ──▶ Server: cek tanda tangan → aktifkan paket
Browser ── GET /api/orders/:id ──▶ "Pembayaran berhasil"
```

| Endpoint | Fungsi |
|---|---|
| `GET /api/config` | Client key & alamat Snap.js |
| `GET /api/me` | Paket aktif akun ini |
| `GET /api/quote?plan=pro&cycle=m` | Harga + PPN dari server |
| `POST /api/checkout` | Buat pesanan & token Snap |
| `POST /api/midtrans/notification` | Webhook Midtrans |
| `GET /api/orders/:id?refresh=1` | Status pesanan (cadangan: tanya Midtrans) |

Harga diatur di `src/plans.js`. Angka dari browser tidak pernah dipakai.

## Tes

```bash
npm test
```

Tes memakai server Midtrans tiruan. Yang dicek: perhitungan harga, tanda tangan palsu ditolak, jumlah salah ditolak, aktivasi tidak dobel, pesanan orang lain tidak terlihat, paket kedaluwarsa.

## Sebelum live (produksi)

- [ ] Akun Midtrans produksi disetujui; ganti key ke key produksi (tanpa awalan `SB-`) dan set `MIDTRANS_IS_PRODUCTION=true`.
- [ ] Jalankan di HTTPS; isi `APP_URL` dengan alamat https Anda.
- [ ] Notification URL produksi sudah diisi.
- [ ] `.env` tidak pernah di-commit (sudah ada di `.gitignore`).

## Batasan versi ini

- **Belum ada login.** Akun dikenali dari cookie per browser, jadi paket hilang jika cookie dihapus atau pindah perangkat. Tambahkan login (email/Google) sebelum ramai pengguna.
- **Daftar QR masih di localStorage browser**; hanya paket & pesanan yang ada di server. Batas 5 QR gratis juga masih dicek di browser.
- **Database berupa file JSON** (`data/db.json`), cocok untuk satu server. Ganti ke PostgreSQL/MySQL jika menjalankan lebih dari satu instance.
- Pindah paket Pro → Bisnis di tengah periode tidak memberi potongan sisa masa Pro.
