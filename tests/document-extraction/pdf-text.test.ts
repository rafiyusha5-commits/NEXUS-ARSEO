import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { describe, it } from "node:test";
import { readFile } from "node:fs/promises";
import { NeedsOcrError } from "../../src/lib/ocr/types.ts";
import { INVOICE_LAYOUT_MARKER, isBilingualInvoice } from "../../src/lib/document-extraction/commodity-evidence.ts";
import { customsLayout, isCustomsForm, type PdfTextItem } from "../../src/lib/document-extraction/customs.ts";
import { PDF_TEXT_LIMITS, PdfTextError, joinPages, mapPages, pdfText, readPdfText } from "../../src/lib/document-extraction/pdf-text.ts";
import { SUPPLIER_LAYOUT_MARKER, isSupplierLayout } from "../../src/lib/document-extraction/supplier-layout.ts";
import { isYilmazCertificate, isYilmazTable, yilmazPage, YILMAZ_MARKER } from "../../src/lib/document-extraction/yilmaz.ts";

// Audit 03.12.2026, Ж7: PDFs are read in a worker thread instead of the server process. The library stays the same, so
// the text Nexus reads must not change by a single character. `before` is the PDF branch of
// src/lib/document-extraction/text.ts as it was until then (main 9a9810c), run in this process; synthetic PDFs only.
// It gets the file as an exact Uint8Array: the old `parse(Buffer.from(bytes))` made pdf.js read the wrong bytes of
// files under 32 KB on Node 24 (see "reads small files from Node's buffer pool"), so it is compared where it worked.
const require = createRequire(import.meta.url);
type Parse = (input: Uint8Array, options?: { pagerender: (page: { getTextContent(): Promise<{ items: PdfTextItem[] }> }) => Promise<string> }) => Promise<{ text?: string }>;
const parse = require("pdf-parse/lib/pdf-parse.js") as Parse;
const exact = (bytes: Uint8Array) => new Uint8Array(bytes);

async function before(bytes: Uint8Array) {
  const result = await parse(exact(bytes));
  const text = result.text?.trim() ?? "";
  if (text.replace(/\s/g, "").length < 40) throw new NeedsOcrError("scan_pdf");
  if (isYilmazTable(text)) {
    const pages: ReturnType<typeof yilmazPage>[] = [];
    await parse(exact(bytes), { pagerender: async page => { pages.push(yilmazPage((await page.getTextContent()).items)); return ""; } });
    return text + YILMAZ_MARKER + JSON.stringify(pages);
  }
  if (isYilmazCertificate(text)) {
    const layout = await parse(exact(bytes), { pagerender: async page => customsLayout((await page.getTextContent()).items) + "\n\f\n" });
    return layout.text?.trim() || text;
  }
  if (isCustomsForm(text) || isBilingualInvoice(text) || isSupplierLayout(text)) {
    const layout = await parse(exact(bytes), { pagerender: async page => customsLayout((await page.getTextContent()).items) + "\n\f\n" });
    return isCustomsForm(text) ? layout.text?.trim() || text : text + (isSupplierLayout(text) ? SUPPLIER_LAYOUT_MARKER : INVOICE_LAYOUT_MARKER) + (layout.text?.trim() ?? "");
  }
  return text;
}

const after = async (bytes: Uint8Array) => pdfText(await readPdfText(bytes));

// Synthetic PDFs printed by Chromium (tests/fixtures/pdf/make.mjs), one per branch of the reader, and a scan.
const fixture = (name: string) => () => readFile(new URL(`../fixtures/${name}`, import.meta.url)).then(bytes => new Uint8Array(bytes));
const samples: Record<string, () => Promise<Uint8Array>> = {
  "plain text, two pages": fixture("pdf/plain-two-pages.pdf"),
  "customs declaration": fixture("pdf/customs-declaration.pdf"),
  "bilingual invoice": fixture("pdf/bilingual-invoice.pdf"),
  "supplier layout": fixture("pdf/supplier-layout.pdf"),
  "Yilmaz table": fixture("pdf/yilmaz-table.pdf"),
  "Yilmaz certificate": fixture("pdf/yilmaz-certificate.pdf"),
  "letter-spaced, rotated, ligatures": fixture("pdf/spaced-and-rotated.pdf"),
  "scan without a text layer": fixture("ocr/scan.pdf"),
};

describe("PDF text in a worker thread", () => {
  for (const [name, make] of Object.entries(samples)) {
    it(`reads the same text as before: ${name}`, async () => {
      const bytes = await make();
      const expected = await before(bytes).catch(error => error);
      const actual = await after(bytes).catch(error => error);
      // A scan goes to recognition in both; no fixture is unreadable.
      if (expected instanceof NeedsOcrError) return assert.ok(actual instanceof NeedsOcrError, `${name}: ${actual}`);
      assert.equal(typeof expected, "string", `${name}: ${expected}`);
      assert.equal(actual, expected);
    });
  }

  it("goes down every branch of the old reader", async () => {
    const texts = await Promise.all(Object.values(samples).map(make => make().then(after).catch(() => "")));
    assert.ok(texts.some(text => text.includes(YILMAZ_MARKER)), "Yilmaz table");
    assert.ok(texts.some(text => text.includes(SUPPLIER_LAYOUT_MARKER)), "supplier layout");
    assert.ok(texts.some(text => text.includes(INVOICE_LAYOUT_MARKER)), "bilingual invoice");
    // Customs forms and certificates are replaced by the layout rebuilt from item positions: cells joined with " | ".
    for (const name of ["customs declaration", "Yilmaz certificate"]) {
      const pdf = await readPdfText(await samples[name]());
      assert.notEqual(pdfText(pdf), pdf.text.trim(), name);
      assert.match(pdfText(pdf), / \| /, name);
    }
  });

  it("keeps every page, one entry per page", async () => {
    const result = await readPdfText(await samples["plain text, two pages"]());
    assert.equal(result.pages.length, 2);
    assert.ok(result.pages.every(page => page && page.length > 0));
    assert.match(result.text, /^\n\nУпаковочный лист \/ Packing list 2611-07/);
  });

  it("reads small files from Node's buffer pool", async () => {
    // Small Buffers share one slab of memory (half of Buffer.poolSize: 32 KB in Node 24, 4 KB in Node 22). pdf.js 1.10
    // copies a Buffer through that pool and then reads the wrong bytes: such files failed with "bad XRef entry".
    const files = await Promise.all(["Yilmaz table", "Yilmaz certificate", "supplier layout"].map(name => samples[name]()));
    const pooled = files.map(file => Buffer.from(file));
    for (const [index, buffer] of pooled.entries()) {
      assert.deepEqual(await readPdfText(buffer), await readPdfText(files[index]), `file ${index + 1}`);
    }
    // A tiny file (pdf-lib, about 1 KB: pooled in every Node version) reads, also as a view into a larger buffer.
    const { PDFDocument, StandardFonts } = await import("pdf-lib");
    const document = await PDFDocument.create();
    document.addPage().drawText("Declaration valid until 31.12.2027. Readonly original document.", { font: await document.embedFont(StandardFonts.Helvetica) });
    const file = await document.save({ useObjectStreams: false });
    const alone = await readPdfText(Buffer.from(file));
    assert.match(alone.text, /Declaration valid until 31\.12\.2027/);
    const memory = new Uint8Array(840 + file.length);
    memory.set(files[0].subarray(0, 840));
    memory.set(file, 840);
    assert.deepEqual(await readPdfText(memory.subarray(840)), alone);
    // The caller's memory is copied, never handed over or changed.
    const copy = Buffer.from(pooled[0]);
    await readPdfText(pooled[0]);
    assert.deepEqual(pooled[0], copy);
  });

  it("rejects a broken file without touching the server process", async () => {
    await assert.rejects(readPdfText(new TextEncoder().encode("%PDF-1.4\nnot really a pdf")), (error: unknown) => error instanceof PdfTextError && error.code === "PDF_UNREADABLE");
  });

  it("stops a reading that takes too long", async () => {
    await assert.rejects(readPdfText(await samples["customs declaration"](), { timeoutMs: 1 }), (error: unknown) => error instanceof PdfTextError && error.code === "PDF_TIMEOUT");
  });

  it("refuses a file over the limit before reading it", async () => {
    await assert.rejects(readPdfText(new Uint8Array(PDF_TEXT_LIMITS.bytes + 1)), (error: unknown) => error instanceof PdfTextError && error.code === "PDF_TOO_LARGE");
  });

  it("joins pages as pdf-parse does, unreadable pages and failing readers included", () => {
    const item = (str: string): PdfTextItem => ({ str, transform: [1, 0, 0, 1, 0, 0] });
    const pages = [[item("a")], null, [item("boom")], [item("b")]];
    const render = (items: PdfTextItem[]) => { if (items[0].str === "boom") throw new Error("boom"); return items[0].str + "\f"; };
    assert.equal(joinPages(pages, render), "\n\na\f\n\n\n\n\n\nb\f");
    assert.deepEqual(mapPages(pages, render), ["a\f", "b\f"]);
  });
});
