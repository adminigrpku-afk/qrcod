# QRCOD

Dashboard pembuat kode QR dengan paket berbayar. Pembayaran memakai **invoice + transfer bank**: tanpa payment gateway, tanpa API key. Invoice PDF dicetak oleh library **[PDFKit](https://pdfkit.org)**.

## Menjalankan

Butuh Node.js 20.12 atau lebih baru.

```bash
npm install
cp .env.example .env
npm start
```

- Situs: http://localhost:3000
- Admin: http://localhost:3000/admin

Isi `.env` dengan data bisnis, rekening bank, dan `ADMIN_PASSWORD`. Tanpa `.env` situs tetap jalan, tetapi invoice memakai rekening contoh dan halaman admin terkunci.

## Alur pembayaran

1. Pembeli pilih paket → isi nama & email → **Buat invoice**.
2. Invoice muncul dengan nomor (mis. `INV/QRCOD/2026/12/0001`), total + PPN 11%, dan rekening tujuan. Bisa **dicetak / diunduh sebagai PDF**.
3. Pembeli transfer, lalu klik **Saya sudah transfer** (boleh tambah catatan).
4. Anda buka `/admin` → tab **Perlu dicek** → cek mutasi rekening → **Tandai lunas**.
5. Paket pembeli langsung aktif, dan PDF invoice-nya berubah berstempel **LUNAS**.

Invoice yang tidak dibayar dalam 3 hari otomatis batal.

## Struktur

| File | Isi |
|---|---|
| `src/plans.js` | Daftar harga (satu-satunya sumber harga) |
| `src/app.js` | API: akun, invoice, admin |
| `src/invoice-pdf.js` | Tata letak PDF invoice (PDFKit) |
| `public/index.html` | Dashboard pembeli |
| `public/admin.html` | Halaman verifikasi pembayaran |

## Tes

```bash
npm test
```

## Online-kan (hosting)

Aplikasi Node biasa, bisa dijalankan di VPS atau layanan seperti Render/Railway:

- Perintah start: `npm start`; isi variabel dari `.env.example` di pengaturan hosting.
- Pakai HTTPS dan isi `APP_URL` dengan alamat https Anda.
- Data tersimpan di `data/db.json`: pastikan hosting punya **disk permanen**, atau data hilang saat restart.

## Batasan

- **Belum ada login pembeli.** Akun dikenali dari cookie browser; paket hilang bila cookie dihapus atau pindah perangkat.
- Daftar QR dan batas 5 QR gratis masih disimpan di browser.
- Verifikasi transfer manual oleh admin. Untuk otomatis, pasang payment gateway (mis. Midtrans/Xendit) nanti.
- Database file JSON, cocok untuk satu server.
