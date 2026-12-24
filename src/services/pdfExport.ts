import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import type { PdfAnnotation } from '../types/annotation';

function hexToRgb(hex: string) {
  const clean = hex.replace('#', '');
  const full =
    clean.length === 3
      ? clean
          .split('')
          .map((c) => c + c)
          .join('')
      : clean;
  const num = parseInt(full, 16);
  const r = ((num >> 16) & 255) / 255;
  const g = ((num >> 8) & 255) / 255;
  const b = (num & 255) / 255;
  return rgb(isNaN(r) ? 1 : r, isNaN(g) ? 0.8 : g, isNaN(b) ? 0 : b);
}

/**
 * Generates a realistic multi-page sample PDF in-memory for immediate demo/testing
 * before the user connects their GitHub repository.
 */
export async function createSamplePdfBytes(): Promise<Uint8Array> {
  const pdfDoc = await PDFDocument.create();
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);

  const page1 = pdfDoc.addPage([595.28, 841.89]); // A4
  const { height: h1 } = page1.getSize();

  page1.drawRectangle({
    x: 40,
    y: h1 - 110,
    width: 515,
    height: 70,
    color: rgb(0.12, 0.16, 0.28),
  });
  page1.drawText('RISET ARSITEKTUR DOKUMEN INTERAKTIF 2026', {
    x: 56,
    y: h1 - 70,
    size: 16,
    font: fontBold,
    color: rgb(1, 1, 1),
  });
  page1.drawText('Sample PDF untuk Pengujian Anotasi Lengkap & Sinkronisasi GitHub', {
    x: 56,
    y: h1 - 92,
    size: 10,
    font: fontRegular,
    color: rgb(0.75, 0.82, 0.96),
  });

  const paragraphs = [
    '1. Ringkasan Eksekutif',
    'Dokumen ini dibuat otomatis sebagai contoh uji coba untuk GitPDF Annotator.',
    'Anda dapat menggunakan toolbar di atas untuk melakukan highlight teks, coretan',
    'pena bebas (freehand ink), kotak, panah, catatan tempel (sticky note), serta stempel.',
    '',
    '2. Alur Kerja Repositori GitHub',
    '- Upload file PDF baru dari dashboard -> Status otomatis menjadi "Baru Masuk".',
    '- Buka PDF dan tambahkan anotasi -> Klik "Simpan ke GitHub".',
    '- Status dokumen otomatis berubah menjadi "Sudah Anotate" dengan jumlah catatan.',
    '',
    '3. Fitur Anotasi yang Tersedia',
    'a) Highlight & Underline: Tandai bagian penting dengan warna transparan.',
    'b) Freehand Pen: Gambar bebas atau tanda tangan di atas dokumen.',
    'c) Shapes & Arrows: Buat kotak fokus, lingkaran, dan panah penunjuk.',
    'd) Sticky Notes & Text Box: Tambahkan komentar riset atau teks langsung.',
    'e) Export PDF: Unduh PDF hasil anotasi yang sudah tertanam permanen (flattened).',
  ];

  let y = h1 - 155;
  for (const line of paragraphs) {
    const isHeading = /^[1-3]\./.test(line);
    page1.drawText(line, {
      x: 48,
      y,
      size: isHeading ? 13 : 10.5,
      font: isHeading ? fontBold : fontRegular,
      color: isHeading ? rgb(0.1, 0.15, 0.3) : rgb(0.2, 0.23, 0.3),
    });
    y -= isHeading ? 24 : 18;
  }

  // Draw a sample diagram box on page 1
  page1.drawRectangle({
    x: 48,
    y: 220,
    width: 500,
    height: 150,
    borderColor: rgb(0.3, 0.4, 0.7),
    borderWidth: 1.5,
    color: rgb(0.96, 0.97, 1),
  });
  page1.drawText('Area Uji Anotasi Visual / Diagram', {
    x: 64,
    y: 345,
    size: 11,
    font: fontBold,
    color: rgb(0.2, 0.3, 0.6),
  });
  page1.drawText('Coba gambar panah, kotak, atau tempelkan Sticky Note di dalam kotak ini.', {
    x: 64,
    y: 320,
    size: 10,
    font: fontRegular,
    color: rgb(0.35, 0.4, 0.5),
  });

  // Page 2
  const page2 = pdfDoc.addPage([595.28, 841.89]);
  const { height: h2 } = page2.getSize();
  page2.drawText('Halaman 2 — Tabel Evaluasi & Catatan Review', {
    x: 48,
    y: h2 - 60,
    size: 14,
    font: fontBold,
    color: rgb(0.1, 0.15, 0.3),
  });

  const rows = [
    ['Komponen', 'Status', 'Keterangan'],
    ['GitHub Contents API', 'Aktif', 'Upload PDF & Sidecar JSON (.annotations)'],
    ['PDF.js Renderer', 'Aktif', 'Render presisi + Text Layer Selection'],
    ['PDF-Lib Exporter', 'Aktif', 'Flatten anotasi ke file PDF siap unduh'],
    ['Undo / Redo Stack', 'Aktif', 'Mendukung riwayat perubahan anotasi'],
  ];

  let ry = h2 - 110;
  rows.forEach((row, idx) => {
    page2.drawRectangle({
      x: 48,
      y: ry - 6,
      width: 500,
      height: 24,
      color: idx === 0 ? rgb(0.15, 0.2, 0.35) : idx % 2 === 0 ? rgb(0.95, 0.96, 0.98) : rgb(1, 1, 1),
      borderColor: rgb(0.82, 0.85, 0.9),
      borderWidth: 0.7,
    });
    const textColor = idx === 0 ? rgb(1, 1, 1) : rgb(0.15, 0.18, 0.25);
    const f = idx === 0 ? fontBold : fontRegular;
    page2.drawText(row[0], { x: 56, y: ry + 2, size: 10, font: f, color: textColor });
    page2.drawText(row[1], { x: 220, y: ry + 2, size: 10, font: f, color: textColor });
    page2.drawText(row[2], { x: 310, y: ry + 2, size: 10, font: f, color: textColor });
    ry -= 26;
  });

  return await pdfDoc.save();
}

/**
 * Flattens all annotations onto the original PDF bytes using pdf-lib.
 */
export async function exportAnnotatedPdfBytes(
  originalBytes: Uint8Array,
  annotations: PdfAnnotation[]
): Promise<Uint8Array> {
  const pdfDoc = await PDFDocument.load(originalBytes);
  const pages = pdfDoc.getPages();
  const font = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);

  for (const ann of annotations) {
    const page = pages[ann.page - 1];
    if (!page) continue;

    const { width: pw, height: ph } = page.getSize();
    const color = hexToRgb(ann.color || '#facc15');
    // Convert top-left normalized coords to PDF bottom-left coords
    const x = ann.x * pw;
    const w = ann.width * pw;
    const h = ann.height * ph;
    const yBottom = ph - (ann.y + ann.height) * ph;
    const yTop = ph - ann.y * ph;

    switch (ann.type) {
      case 'highlight': {
        page.drawRectangle({
          x,
          y: yBottom,
          width: w,
          height: h,
          color,
          opacity: ann.opacity ?? 0.35,
        });
        break;
      }
      case 'underline': {
        page.drawLine({
          start: { x, y: yBottom },
          end: { x: x + w, y: yBottom },
          thickness: Math.max(1.5, (ann.strokeWidth || 2) * 0.8),
          color,
          opacity: 0.9,
        });
        break;
      }
      case 'strikethrough': {
        const yMid = yBottom + h / 2;
        page.drawLine({
          start: { x, y: yMid },
          end: { x: x + w, y: yMid },
          thickness: Math.max(1.5, (ann.strokeWidth || 2) * 0.8),
          color,
          opacity: 0.9,
        });
        break;
      }
      case 'rect': {
        page.drawRectangle({
          x,
          y: yBottom,
          width: w,
          height: h,
          borderColor: color,
          borderWidth: ann.strokeWidth || 2,
          opacity: ann.opacity ?? 1,
        });
        break;
      }
      case 'circle': {
        page.drawEllipse({
          x: x + w / 2,
          y: yBottom + h / 2,
          xScale: Math.abs(w / 2),
          yScale: Math.abs(h / 2),
          borderColor: color,
          borderWidth: ann.strokeWidth || 2,
          opacity: ann.opacity ?? 1,
        });
        break;
      }
      case 'arrow': {
        const sx = ann.x * pw;
        const sy = ph - ann.y * ph;
        const ex = (ann.x2 ?? ann.x + ann.width) * pw;
        const ey = ph - (ann.y2 ?? ann.y + ann.height) * ph;
        const thickness = ann.strokeWidth || 2.5;
        page.drawLine({
          start: { x: sx, y: sy },
          end: { x: ex, y: ey },
          thickness,
          color,
        });
        // Arrowhead
        const angle = Math.atan2(ey - sy, ex - sx);
        const headLen = 10 + thickness;
        page.drawLine({
          start: { x: ex, y: ey },
          end: {
            x: ex - headLen * Math.cos(angle - Math.PI / 6),
            y: ey - headLen * Math.sin(angle - Math.PI / 6),
          },
          thickness,
          color,
        });
        page.drawLine({
          start: { x: ex, y: ey },
          end: {
            x: ex - headLen * Math.cos(angle + Math.PI / 6),
            y: ey - headLen * Math.sin(angle + Math.PI / 6),
          },
          thickness,
          color,
        });
        break;
      }
      case 'pen': {
        const pts = ann.points || [];
        for (let i = 1; i < pts.length; i++) {
          page.drawLine({
            start: { x: pts[i - 1].x * pw, y: ph - pts[i - 1].y * ph },
            end: { x: pts[i].x * pw, y: ph - pts[i].y * ph },
            thickness: ann.strokeWidth || 2.5,
            color,
            opacity: ann.opacity ?? 0.9,
          });
        }
        break;
      }
      case 'text': {
        const fontSize = ann.fontSize || 13;
        const content = ann.text || '';
        const lines = content.split('\n');
        lines.forEach((line, idx) => {
          page.drawText(line, {
            x,
            y: yTop - fontSize - idx * (fontSize * 1.25),
            size: fontSize,
            font,
            color,
          });
        });
        break;
      }
      case 'stamp': {
        const label = ann.stampLabel || 'APPROVED';
        const boxW = Math.max(95, label.length * 9.5 + 20);
        const boxH = 26;
        page.drawRectangle({
          x,
          y: yTop - boxH,
          width: boxW,
          height: boxH,
          borderColor: color,
          borderWidth: 2,
          color,
          opacity: 0.12,
        });
        page.drawRectangle({
          x,
          y: yTop - boxH,
          width: boxW,
          height: boxH,
          borderColor: color,
          borderWidth: 2,
        });
        page.drawText(label, {
          x: x + 10,
          y: yTop - 18,
          size: 11,
          font: fontBold,
          color,
        });
        break;
      }
      case 'note': {
        // Draw sticky note pin + callout box
        page.drawCircle({
          x: x + 8,
          y: yTop - 8,
          size: 8,
          color,
          borderColor: rgb(0.1, 0.1, 0.1),
          borderWidth: 1,
        });
        if (ann.text) {
          const noteText = ann.text.slice(0, 60) + (ann.text.length > 60 ? '...' : '');
          page.drawText(`[Note] ${noteText}`, {
            x: x + 20,
            y: yTop - 11,
            size: 8.5,
            font: fontBold,
            color: rgb(0.15, 0.15, 0.2),
          });
        }
        break;
      }
    }
  }

  return await pdfDoc.save();
}
