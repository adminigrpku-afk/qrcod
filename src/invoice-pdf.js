// Cetak invoice PDF dengan PDFKit (library pihak ketiga).
import PDFDocument from 'pdfkit';

const rp = n => 'Rp' + Number(n).toLocaleString('id-ID');
const tgl = s => new Date(s).toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Asia/Jakarta' });
const STATUS = { unpaid: 'BELUM DIBAYAR', awaiting: 'MENUNGGU VERIFIKASI', paid: 'LUNAS', cancelled: 'DIBATALKAN' };

export function invoicePdf(inv, seller) {
  const doc = new PDFDocument({ size: 'A4', margin: 50, info: { Title: inv.number, Author: seller.name } });
  const blue = '#1f4fff', ink = '#0d1330', mute = '#5b6382';
  const W = doc.page.width - 100;

  doc.rect(0, 0, doc.page.width, 110).fill(blue);
  doc.fillColor('#fff').font('Helvetica-Bold').fontSize(26).text(seller.name, 50, 38);
  doc.font('Helvetica').fontSize(10).text(seller.address || '', 50, 72, { width: W / 2 });
  doc.font('Helvetica-Bold').fontSize(20).text('INVOICE', 50, 38, { width: W, align: 'right' });
  doc.font('Helvetica').fontSize(10).text(inv.number, 50, 66, { width: W, align: 'right' });

  let y = 135;
  doc.fillColor(ink).font('Helvetica-Bold').fontSize(10).text('DITAGIHKAN KEPADA', 50, y);
  doc.text('DETAIL', 330, y);
  doc.font('Helvetica').fillColor(ink).fontSize(11);
  doc.text(inv.buyer.name, 50, y + 16).fillColor(mute).text(inv.buyer.email, 50, y + 32);
  const det = [['Tanggal', tgl(inv.createdAt)], ['Jatuh tempo', tgl(inv.dueAt)], ['Status', STATUS[inv.status] || inv.status]];
  det.forEach(([k, v], i) => {
    doc.fillColor(mute).text(k, 330, y + 16 + i * 16);
    doc.fillColor(k === 'Status' ? (inv.status === 'paid' ? '#14a866' : '#e5484d') : ink).text(v, 420, y + 16 + i * 16, { width: W + 50 - 420, align: 'right' });
  });

  y = 240;
  doc.rect(50, y, W, 24).fill('#e8edff');
  doc.fillColor(ink).font('Helvetica-Bold').fontSize(10).text('Deskripsi', 60, y + 7).text('Jumlah', 50, y + 7, { width: W - 10, align: 'right' });
  doc.font('Helvetica').fontSize(11);
  y += 34;
  for (const it of inv.items) {
    doc.fillColor(ink).text(it.name, 60, y).text(rp(it.amount), 50, y, { width: W - 10, align: 'right' });
    y += 22;
  }
  doc.moveTo(50, y).lineTo(50 + W, y).strokeColor('#e2e6f2').stroke();
  y += 10;
  doc.font('Helvetica-Bold').fontSize(14).text('Total', 60, y).text(rp(inv.total), 50, y, { width: W - 10, align: 'right' });

  y += 50;
  doc.rect(50, y, W, 92).fill('#f4f6fb');
  doc.fillColor(ink).font('Helvetica-Bold').fontSize(11).text('Cara pembayaran: transfer bank', 64, y + 12);
  doc.font('Helvetica').fontSize(11)
    .text(`Bank: ${seller.bank}`, 64, y + 32)
    .text(`No. rekening: ${seller.account}`, 64, y + 48)
    .text(`Atas nama: ${seller.holder}`, 64, y + 64);
  doc.fillColor(mute).fontSize(9).text(`Cantumkan ${inv.number} di berita transfer.`, 300, y + 64, { width: W + 50 - 314, align: 'right' });

  if (inv.status === 'paid') {
    doc.save().rotate(-20, { origin: [300, 420] }).fillColor('#14a866').opacity(0.18).font('Helvetica-Bold').fontSize(90).text('LUNAS', 150, 380).restore();
  }
  doc.fillColor(mute).opacity(1).font('Helvetica').fontSize(9)
    .text(`${seller.name}${seller.email ? ' · ' + seller.email : ''}`, 50, doc.page.height - 70, { width: W, align: 'center' });
  doc.end();
  return doc;
}
