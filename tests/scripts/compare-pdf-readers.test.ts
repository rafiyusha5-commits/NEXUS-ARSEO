import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { PdfTextItem } from "../../src/lib/document-extraction/customs.ts";
import { compare, pageText, readWithPdfjs, reading } from "../../scripts/compare-pdf-readers.mts";
import { NeedsOcrError } from "../../src/lib/ocr/types.ts";

// scripts/compare-pdf-readers.mts: the parts that decide what the owner sees. The real pdfjs-dist is not installed in
// the project, so the reader is checked with a stand-in of its API.
const item = (str: string, y: number, x = 0): PdfTextItem => ({ str, transform: [1, 0, 0, 1, x, y], width: str.length * 5 });

describe("compare PDF readers", () => {
  it("joins a page like pdf-parse: one line per baseline", () => {
    assert.equal(pageText([item("Invoice", 800), item(" 42", 800), item("Total", 780)]), "Invoice 42\nTotal");
    // pdf-parse treats a first baseline of 0 as "no line yet".
    assert.equal(pageText([item("a", 0), item("b", 10)]), "ab");
  });

  it("reads every page through the pdfjs API and keeps an unreadable page as empty", async () => {
    const pages = [[item("Page one", 800)], null, [item("Page three", 800)]];
    const pdfjs = { getDocument: () => ({
      promise: Promise.resolve({ numPages: 3, getPage: async (n: number) => {
        if (!pages[n - 1]) throw new Error("broken page");
        return { getTextContent: async () => ({ items: [...pages[n - 1]!, { str: undefined }] as PdfTextItem[] }), cleanup() {} };
      } }),
      destroy: async () => {},
    }) };
    const result = await readWithPdfjs(pdfjs, new Uint8Array([37, 80, 68, 70]));
    assert.equal(result.text, "\n\nPage one\n\n\n\nPage three");
    assert.deepEqual(result.pages.map(page => page?.length ?? null), [1, null, 1]);
  });

  it("tells scans and unreadable files apart", async () => {
    assert.deepEqual(await reading(async () => { throw new NeedsOcrError("scan_pdf"); }), { outcome: "scan" });
    assert.deepEqual(await reading(async () => { throw new Error("bad XRef entry"); }), { outcome: "unreadable" });
  });

  it("reports what changes for the employee, field names only", () => {
    const text = "Счёт-фактура № 2611-07 от 28.11.2026\nПоставщик: Synthetic Foods GmbH\n".repeat(3);
    const same = compare({ outcome: "text", text }, { outcome: "text", text });
    assert.deepEqual(same, { outcome: "text", sameText: true, changedLines: 0, sameKind: true, differentFields: [] });
    const spaced = compare({ outcome: "text", text }, { outcome: "text", text: text.replaceAll("Поставщик:", "Поставщик :") });
    assert.equal(spaced.sameText, false);
    assert.equal(spaced.changedLines, 3);
    assert.ok(spaced.differentFields.every(name => /^[a-z_]+$/.test(name)), "only field names, never values");
    assert.deepEqual(compare({ outcome: "unreadable" }, { outcome: "text", text }).outcome, "unreadable → text");
  });
});
