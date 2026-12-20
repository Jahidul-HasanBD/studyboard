import { buildPdf } from "../data/pdf";

const toLatin1 = (bytes: Uint8Array) =>
  Array.from(bytes)
    .map((byte) => String.fromCharCode(byte))
    .join("");

const readBlob = (blob: Blob) =>
  new Promise<Uint8Array>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(new Uint8Array(reader.result as ArrayBuffer));
    reader.onerror = () => reject(reader.error);
    reader.readAsArrayBuffer(blob);
  });

const JPEG_BYTES = new Uint8Array([
  0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0xff, 0xd9,
]);

describe("buildPdf", () => {
  it("writes one A4 image page per page with a valid xref table", async () => {
    const blob = buildPdf({
      title: "Test",
      pages: [
        { jpeg: JPEG_BYTES, width: 10, height: 20 },
        { jpeg: JPEG_BYTES, width: 30, height: 40 },
      ],
    });

    expect(blob.type).toBe("application/pdf");
    const bytes = await readBlob(blob);
    const text = toLatin1(bytes);

    expect(text.startsWith("%PDF-1.4\n")).toBe(true);
    expect(text).toContain("/Type /Catalog /Pages 2 0 R");
    expect(text).toContain("/Count 2");
    expect(text).toContain("/Title <FEFF0054006500730074>");
    expect(text.match(/\/Type \/Page /g)).toHaveLength(2);
    expect(text.match(/\/MediaBox \[0 0 595\.28 841\.89\]/g)).toHaveLength(2);
    expect(text).toContain("/Width 10 /Height 20");
    expect(text).toContain("/Width 30 /Height 40");
    expect(text).toContain("q\n595.28 0 0 841.89 0 0 cm\n/Im0 Do\nQ");

    // The JPEG bytes of both pages are embedded as-is.
    const jpegText = toLatin1(JPEG_BYTES);
    let copies = 0;
    for (
      let index = text.indexOf(jpegText);
      index !== -1;
      index = text.indexOf(jpegText, index + 1)
    ) {
      copies++;
    }
    expect(copies).toBe(2);

    // startxref points at the xref table, and every xref entry points at
    // the start of its "N 0 obj" object.
    const startxref = Number(text.match(/startxref\n(\d+)\n%%EOF\n$/)![1]);
    expect(text.slice(startxref, startxref + 5)).toBe("xref\n");
    expect(text.slice(startxref)).toContain("0 10\n");

    const xrefLines = text.slice(startxref).split("\n").slice(2, 12);
    expect(xrefLines[0]).toBe("0000000000 65535 f ");
    for (let objectNumber = 1; objectNumber <= 9; objectNumber++) {
      const entry = xrefLines[objectNumber];
      expect(entry).toMatch(/^\d{10} 00000 n $/);
      const offset = Number(entry.slice(0, 10));
      expect(text.startsWith(`${objectNumber} 0 obj\n`, offset)).toBe(true);
    }
  });

  it("rejects an empty page list", () => {
    expect(() => buildPdf({ pages: [] })).toThrow();
  });
});
