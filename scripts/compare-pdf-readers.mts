// Compares how Nexus reads supplier PDFs now (pdf-parse 1.1.1, pdf.js 1.10.100, in a worker) with the supported
// pdfjs-dist, on a folder of real PDFs on the owner's computer (audit 2026-12-03, Ж7). Prints only counts, sizes, a
// short file hash and the names of recognised fields that differ — never document text, field values or file names,
// so the output can be shared. Nothing is uploaded and nothing is written next to the PDFs.
//
//   npm install --prefix /tmp/pdfjs --no-audit --no-fund pdfjs-dist@6.5.438
//   node --disable-warning=ExperimentalWarning scripts/compare-pdf-readers.mts <folder with PDFs> /tmp/pdfjs [report.json]
//
// Run from the repository root: the current reader starts its worker from src/lib/document-extraction.
import { createHash } from "node:crypto";
import { readdir, readFile, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { NeedsOcrError } from "../src/lib/ocr/types.ts";
import type { PdfTextItem } from "../src/lib/document-extraction/customs.ts";
import { pdfText, readPdfText, type PdfText } from "../src/lib/document-extraction/pdf-text.ts";
import { detectShipmentSourceKind, extractShipmentFields } from "../src/lib/document-extraction/rules.ts";

// The page text exactly as pdf-parse's render_page builds it: items on the same baseline joined, a new line otherwise.
export function pageText(items: PdfTextItem[]) {
  let lastY: number | undefined, text = "";
  for (const item of items) {
    if (lastY == item.transform[5] || !lastY) text += item.str;
    else text += "\n" + item.str;
    lastY = item.transform[5];
  }
  return text;
}

type PdfjsModule = { getDocument(source: object): { promise: Promise<PdfjsDocument>; destroy(): Promise<void> } };
type PdfjsDocument = { numPages: number; getPage(n: number): Promise<{ getTextContent(): Promise<{ items: Array<Partial<PdfTextItem> & { str?: string }> }>; cleanup(): void }> };

// The same shape as the current reader returns (pdf-text.ts), so pdfText() and the field readers see it the same way.
export async function readWithPdfjs(pdfjs: PdfjsModule, bytes: Uint8Array): Promise<PdfText> {
  const task = pdfjs.getDocument({ data: new Uint8Array(bytes), isEvalSupported: false, disableFontFace: true, useSystemFonts: false, verbosity: 0 });
  try {
    const document = await task.promise;
    const pages: PdfText["pages"] = [];
    let text = "";
    for (let number = 1; number <= document.numPages; number++) {
      try {
        const page = await document.getPage(number);
        const items = (await page.getTextContent()).items
          .filter((item): item is PdfTextItem => typeof item.str === "string" && Array.isArray(item.transform))
          .map(item => ({ str: item.str, transform: item.transform, width: item.width }));
        page.cleanup();
        pages.push(items);
        text += "\n\n" + pageText(items);
      } catch {
        pages.push(null);
        text += "\n\n";
      }
    }
    return { text, pages };
  } finally {
    await task.destroy();
  }
}

export type Reading = { outcome: "text"; text: string } | { outcome: "scan" | "unreadable" };
export async function reading(read: () => Promise<PdfText>): Promise<Reading> {
  try {
    return { outcome: "text", text: pdfText(await read()) };
  } catch (error) {
    return { outcome: error instanceof NeedsOcrError ? "scan" : "unreadable" };
  }
}

export type Comparison = { outcome: string; sameText: boolean; changedLines: number; sameKind: boolean; differentFields: string[] };
// What changes for the employee: the outcome, the detected document kind and the recognised fields (names only).
export function compare(current: Reading, candidate: Reading): Comparison {
  const outcome = current.outcome === candidate.outcome ? current.outcome : `${current.outcome} → ${candidate.outcome}`;
  if (current.outcome !== "text" || candidate.outcome !== "text") {
    return { outcome, sameText: current.outcome === candidate.outcome, changedLines: 0, sameKind: current.outcome === candidate.outcome, differentFields: [] };
  }
  const a = current.text.split("\n"), b = candidate.text.split("\n");
  const changedLines = Math.max(a.length, b.length) - a.filter((line, index) => line === b[index]).length;
  const before = extractShipmentFields(current.text).data as Record<string, unknown>;
  const after = extractShipmentFields(candidate.text).data as Record<string, unknown>;
  const keys = [...new Set([...Object.keys(before), ...Object.keys(after)])].sort();
  return {
    outcome, sameText: current.text === candidate.text, changedLines,
    sameKind: detectShipmentSourceKind(current.text) === detectShipmentSourceKind(candidate.text),
    differentFields: keys.filter(key => JSON.stringify(before[key]) !== JSON.stringify(after[key])),
  };
}

async function main([folder, pdfjsPrefix, reportPath]: string[]) {
  if (!folder || !pdfjsPrefix) {
    console.error("usage: node --disable-warning=ExperimentalWarning scripts/compare-pdf-readers.mts <folder with PDFs> <pdfjs-dist prefix> [report.json]");
    process.exit(2);
  }
  const require = createRequire(join(resolve(pdfjsPrefix), "package.json"));
  const pdfjs = await import(pathToFileURL(require.resolve("pdfjs-dist/legacy/build/pdf.mjs")).href) as PdfjsModule;
  const files = (await readdir(folder)).filter(name => name.toLowerCase().endsWith(".pdf")).sort();
  const rows: Array<Comparison & { file: string; kb: number }> = [];
  for (const name of files) {
    const bytes = new Uint8Array(await readFile(join(folder, name)));
    const file = createHash("sha256").update(bytes).digest("hex").slice(0, 12);
    const result = compare(await reading(() => readPdfText(bytes)), await reading(() => readWithPdfjs(pdfjs, bytes)));
    rows.push({ file, kb: Math.round(bytes.byteLength / 1024), ...result });
    console.log(`${file}  ${String(Math.round(bytes.byteLength / 1024)).padStart(5)} KB  ${result.outcome.padEnd(20)}  ` +
      `${result.sameText ? "same text" : `${result.changedLines} lines differ`}  ${result.sameKind ? "" : "kind differs  "}` +
      `${result.differentFields.length ? `fields: ${result.differentFields.join(", ")}` : "same fields"}`);
  }
  const count = (test: (row: Comparison) => boolean) => rows.filter(test).length;
  console.log(`\n${rows.length} PDF: same text ${count(row => row.sameText)}, same fields ${count(row => !row.differentFields.length && row.sameKind && !row.outcome.includes("→"))}, ` +
    `outcome changed ${count(row => row.outcome.includes("→"))}, kind changed ${count(row => !row.sameKind)}, fields changed ${count(row => row.differentFields.length > 0)}`);
  if (reportPath) await writeFile(reportPath, JSON.stringify(rows, null, 2));
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) await main(process.argv.slice(2));
