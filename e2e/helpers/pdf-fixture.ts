/**
 * One-page PDFs, generated rather than checked in.
 *
 * The end-to-end spec drives the real pdf.js engine in a real browser: the
 * vendored worker, its module MIME type, the page's CSP and COEP headers, all
 * of which the unit suites mock away. It needs a document with something on
 * the page, and a binary blob in the repository would be a fixture nobody can
 * review. The cross-reference offsets are computed, not typed, so the file is
 * well-formed however the objects below are edited.
 */

/** A PDF of `objects`, numbered from 1, the first of them the catalog. They
 *  are latin1 strings, one character to a byte, so binary streams survive. */
function buildPdf(objects: readonly string[]): Buffer {
  let body = '%PDF-1.4\n';
  const offsets: number[] = [];
  objects.forEach((object, index) => {
    offsets.push(Buffer.byteLength(body, 'latin1'));
    body += `${index + 1} 0 obj\n${object}\nendobj\n`;
  });
  const xref = Buffer.byteLength(body, 'latin1');
  body += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets) {
    body += `${String(offset).padStart(10, '0')} 00000 n \n`;
  }
  body += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(body, 'latin1');
}

function stream(data: string, entries = ''): string {
  const length = Buffer.byteLength(data, 'latin1');
  return `<< ${entries} /Length ${length} >>\nstream\n${data}\nendstream`;
}

/** Text and vector shapes: nothing here needs a decoder. */
export function minimalPdf(text = 'Monize receipt'): Buffer {
  const content = [
    '0.9 0.9 0.9 rg',
    '40 640 320 120 re f',
    '0 0 0 rg',
    'BT /F1 24 Tf 60 700 Td (' + text.replace(/[()\\]/g, '') + ') Tj ET',
    '0 0 1 RG 4 w 40 40 m 360 600 l S',
  ].join('\n');

  return buildPdf([
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 400 800] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    stream(content),
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ]);
}

/**
 * A 32 x 32 one-bit image in CCITT Group 4, the fax coding scanners write: a
 * black bar over columns 8 to 23, white on both sides, the same on every row.
 */
function faxBar(): string {
  const bits = [
    // Row 1: horizontal mode, 8 white, 16 black, then "as the row above"
    // (which is imagined white) for the rest.
    '001' + '10011' + '0000010111' + '1',
    // Rows 2 to 32: both edges of the bar and the row's end are as above.
    '111'.repeat(31),
    // End of the image.
    '000000000001'.repeat(2),
  ].join('');
  const bytes = bits.match(/.{1,8}/g) ?? [];
  return String.fromCharCode(...bytes.map((byte) => parseInt(byte.padEnd(8, '0'), 2)));
}

/**
 * A scanned page: one fax-coded image and nothing else. pdf.js decodes it with
 * a WebAssembly file it fetches while drawing, and without that file it draws
 * the page blank and reports no error (issue #3466). The bar covers the middle
 * of the page: 120 to 280 across and 240 to 560 up, of 400 by 800 points.
 */
export function scannedPdf(): Buffer {
  return buildPdf([
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 400 800] /Contents 4 0 R /Resources << /XObject << /Scan 5 0 R >> >> >>',
    stream('q 320 0 0 320 40 240 cm /Scan Do Q'),
    stream(
      faxBar(),
      '/Type /XObject /Subtype /Image /Width 32 /Height 32 /ColorSpace /DeviceGray /BitsPerComponent 1 ' +
        '/Filter /CCITTFaxDecode /DecodeParms << /K -1 /Columns 32 /Rows 32 >>',
    ),
  ]);
}
