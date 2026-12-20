/**
 * Minimal PDF writer: one A4 page per JPEG image.
 *
 * Keeping this in the app avoids adding a PDF library. Each page is a single
 * DCTDecode (JPEG) image XObject filling the full A4 page.
 */

export type PdfJpegPage = {
  jpeg: Uint8Array;
  width: number;
  height: number;
};

const PDF_A4_WIDTH_PT = 595.28;
const PDF_A4_HEIGHT_PT = 841.89;

const encoder = new TextEncoder();

const formatNumber = (value: number) => String(Math.round(value * 100) / 100);

const toPdfTextString = (text: string) => {
  let hex = "FEFF";
  for (let index = 0; index < text.length; index++) {
    hex += text.charCodeAt(index).toString(16).padStart(4, "0");
  }
  return `<${hex}>`;
};

const toPdfDate = (date: Date) => {
  const pad = (value: number) => String(value).padStart(2, "0");
  return `D:${date.getUTCFullYear()}${pad(date.getUTCMonth() + 1)}${pad(
    date.getUTCDate(),
  )}${pad(date.getUTCHours())}${pad(date.getUTCMinutes())}${pad(
    date.getUTCSeconds(),
  )}Z`;
};

export const buildPdf = ({
  pages,
  title,
}: {
  pages: readonly PdfJpegPage[];
  title?: string;
}): Blob => {
  if (!pages.length) {
    throw new Error("A PDF needs at least one page.");
  }

  const chunks: Uint8Array[] = [];
  let length = 0;

  const write = (data: string | Uint8Array) => {
    const bytes = typeof data === "string" ? encoder.encode(data) : data;
    chunks.push(bytes);
    length += bytes.length;
  };

  const offsets: number[] = [];
  const beginObject = (objectNumber: number) => {
    offsets[objectNumber] = length;
    write(`${objectNumber} 0 obj\n`);
  };
  const endObject = () => write("endobj\n");

  // 1: catalog, 2: page tree, 3: document info, then 3 objects per page.
  const FIRST_PAGE_OBJECT = 4;
  const pageObjectNumber = (index: number) => FIRST_PAGE_OBJECT + index * 3;

  write("%PDF-1.4\n");
  // Binary comment so the file is recognized as containing binary data.
  write(new Uint8Array([0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a]));

  beginObject(1);
  write("<< /Type /Catalog /Pages 2 0 R >>\n");
  endObject();

  beginObject(2);
  const kids = pages
    .map((_, index) => `${pageObjectNumber(index)} 0 R`)
    .join(" ");
  write(`<< /Type /Pages /Kids [${kids}] /Count ${pages.length} >>\n`);
  endObject();

  beginObject(3);
  write("<<");
  if (title) {
    write(` /Title ${toPdfTextString(title)}`);
  }
  write(
    ` /Producer (Excalidraw) /CreationDate (${toPdfDate(new Date())}) >>\n`,
  );
  endObject();

  const width = formatNumber(PDF_A4_WIDTH_PT);
  const height = formatNumber(PDF_A4_HEIGHT_PT);

  pages.forEach((page, index) => {
    const pageObject = pageObjectNumber(index);
    const contentObject = pageObject + 1;
    const imageObject = pageObject + 2;
    const imageName = `Im${index}`;

    const content = `q\n${width} 0 0 ${height} 0 0 cm\n/${imageName} Do\nQ\n`;
    const contentBytes = encoder.encode(content);

    beginObject(pageObject);
    write(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${width} ${height}] ` +
        `/Resources << /XObject << /${imageName} ${imageObject} 0 R >> >> ` +
        `/Contents ${contentObject} 0 R >>\n`,
    );
    endObject();

    beginObject(contentObject);
    write(`<< /Length ${contentBytes.length} >>\nstream\n`);
    write(contentBytes);
    write("endstream\n");
    endObject();

    beginObject(imageObject);
    write(
      `<< /Type /XObject /Subtype /Image /Width ${page.width} /Height ${page.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode ` +
        `/Length ${page.jpeg.length} >>\nstream\n`,
    );
    write(page.jpeg);
    write("\nendstream\n");
    endObject();
  });

  const maxObjectNumber = FIRST_PAGE_OBJECT + pages.length * 3 - 1;
  const xrefOffset = length;

  write(`xref\n0 ${maxObjectNumber + 1}\n`);
  write("0000000000 65535 f \n");
  for (let objectNumber = 1; objectNumber <= maxObjectNumber; objectNumber++) {
    write(`${String(offsets[objectNumber]).padStart(10, "0")} 00000 n \n`);
  }

  write(
    `trailer\n<< /Size ${maxObjectNumber + 1} /Root 1 0 R /Info 3 0 R >>\n` +
      `startxref\n${xrefOffset}\n%%EOF\n`,
  );

  return new Blob(chunks as unknown as BlobPart[], {
    type: "application/pdf",
  });
};
