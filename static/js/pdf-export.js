// Zero-dependency client-side PDF 1.4 writer (300 DPI JPEG Image XObjects)
// Supports single-page or multi-page A4/A5 Portrait & Landscape print-ready PDFs.

const te = new TextEncoder();

export const PAGE_SIZES_PT = {
  a4: { w: 595.28, h: 841.89 },
  a5: { w: 419.53, h: 595.28 },
};

async function canvasToJpegBytes(canvas, quality = 0.94) {
  const blob = await new Promise((resolve, reject) => {
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error('Failed to encode PDF page'))),
      'image/jpeg',
      quality
    );
  });
  return new Uint8Array(await blob.arrayBuffer());
}

function concatChunks(chunks) {
  let total = 0;
  for (const c of chunks) total += c.length;
  const out = new Uint8Array(total);
  let pos = 0;
  for (const c of chunks) {
    out.set(c, pos);
    pos += c.length;
  }
  return out;
}

/**
 * Build a multi-page PDF 1.4 Blob from an array of { canvas, pageW, pageH } objects.
 * pageW / pageH are in PDF points (72 pt = 1 inch).
 */
export async function buildPdfFromCanvases(pages) {
  const encodedPages = [];
  for (const p of pages) {
    const jpeg = await canvasToJpegBytes(p.canvas, 0.94);
    encodedPages.push({
      jpeg,
      imgW: p.canvas.width,
      imgH: p.canvas.height,
      pageW: p.pageW,
      pageH: p.pageH,
    });
  }

  // Object numbering:
  // 1 = Catalog
  // 2 = Pages
  // For page i (0-based):
  //   pageObj = 3 + i * 3
  //   imgObj  = 4 + i * 3
  //   cntObj  = 5 + i * 3
  const objects = [];
  const pageRefs = encodedPages.map((_, i) => `${3 + i * 3} 0 R`).join(' ');

  objects.push(te.encode('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n'));
  objects.push(
    te.encode(`2 0 obj\n<< /Type /Pages /Kids [${pageRefs}] /Count ${encodedPages.length} >>\nendobj\n`)
  );

  for (let i = 0; i < encodedPages.length; i++) {
    const p = encodedPages[i];
    const pageId = 3 + i * 3;
    const imgId = 4 + i * 3;
    const cntId = 5 + i * 3;
    const wPt = p.pageW.toFixed(2);
    const hPt = p.pageH.toFixed(2);

    objects.push(
      te.encode(
        `${pageId} 0 obj\n` +
          `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${wPt} ${hPt}] ` +
          `/Resources << /XObject << /Im0 ${imgId} 0 R >> >> /Contents ${cntId} 0 R >>\n` +
          `endobj\n`
      )
    );

    const imgHeader = te.encode(
      `${imgId} 0 obj\n` +
        `<< /Type /XObject /Subtype /Image /Width ${p.imgW} /Height ${p.imgH} ` +
        `/ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${p.jpeg.length} >>\n` +
        `stream\n`
    );
    const imgFooter = te.encode('\nendstream\nendobj\n');
    objects.push(concatChunks([imgHeader, p.jpeg, imgFooter]));

    const contentStream = `q\n${wPt} 0 0 ${hPt} 0 0 cm\n/Im0 Do\nQ\n`;
    const contentBytes = te.encode(contentStream);
    objects.push(
      te.encode(
        `${cntId} 0 obj\n<< /Length ${contentBytes.length} >>\nstream\n${contentStream}endstream\nendobj\n`
      )
    );
  }

  const header = te.encode('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n');
  const chunks = [header];
  const offsets = [0];
  let cursor = header.length;

  for (const objBytes of objects) {
    offsets.push(cursor);
    chunks.push(objBytes);
    cursor += objBytes.length;
  }

  const xrefOffset = cursor;
  let xref = `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= objects.length; i++) {
    xref += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  const trailer =
    `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\n` +
    `startxref\n${xrefOffset}\n%%EOF\n`;

  chunks.push(te.encode(xref + trailer));
  return new Blob([concatChunks(chunks)], { type: 'application/pdf' });
}
