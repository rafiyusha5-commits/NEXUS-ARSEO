import { Worker } from "node:worker_threads";
import { readFileSync } from "node:fs";
import { join } from "node:path";
// Side-effect import: lets Next trace pdf-parse and its pdf.js build for the routes that read PDFs in the worker.
import "pdf-parse/lib/pdf-parse.js";
import { NeedsOcrError } from "../ocr/types.ts";
import { INVOICE_LAYOUT_MARKER, isBilingualInvoice } from "./commodity-evidence.ts";
import { customsLayout, isCustomsForm, type PdfTextItem } from "./customs.ts";
import { SUPPLIER_LAYOUT_MARKER, isSupplierLayout } from "./supplier-layout.ts";
import { isYilmazCertificate, isYilmazTable, yilmazPage, YILMAZ_MARKER } from "./yilmaz.ts";

// The text layer of a PDF: `text` as pdf-parse returns it, `pages` the text items of each page (null where pdf-parse
// could not read the page).
export type PdfText = { text: string; pages: (PdfTextItem[] | null)[] };

// Supplier PDFs are read in a disposable worker thread with its own memory and time limits (audit 03.12.2026, Ж7):
// a broken or hostile file stops the worker, not the server. Documents are at most 4 MB (MAX_DOCUMENT_FILE_SIZE_BYTES);
// the limit here leaves room for files read from other sources.
export const PDF_TEXT_LIMITS = { bytes: 16 * 1024 * 1024, timeoutMs: 30_000, memoryMb: 256 };

export class PdfTextError extends Error {
  readonly code: "PDF_TOO_LARGE" | "PDF_TIMEOUT" | "PDF_UNREADABLE";
  constructor(code: PdfTextError["code"]) {
    super(code);
    this.name = "PdfTextError";
    this.code = code;
  }
}

export async function readPdfText(bytes: Uint8Array, limits: Partial<typeof PDF_TEXT_LIMITS> = {}): Promise<PdfText> {
  const { bytes: maxBytes, timeoutMs, memoryMb } = { ...PDF_TEXT_LIMITS, ...limits };
  if (bytes.byteLength > maxBytes) throw new PdfTextError("PDF_TOO_LARGE");
  const source = readFileSync(join(process.cwd(), "src/lib/document-extraction/pdf-text-worker.cjs"), "utf8");
  // An exact copy of the file in its own memory (new Uint8Array copies; Buffer#slice would not). pdf.js 1.10 can read
  // bytes next to the file's view of a larger buffer (small Node buffers share one pool), so the worker gets only the file.
  const file = new Uint8Array(bytes);
  const worker = new Worker(source, { eval: true, execArgv: [], env: {}, workerData: { bytes: file, base: process.cwd() },
    transferList: [file.buffer], resourceLimits: { maxOldGenerationSizeMb: memoryMb, maxYoungGenerationSizeMb: 32 } });
  return new Promise<PdfText>((resolve, reject) => {
    let settled = false;
    const finish = (outcome: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      void worker.terminate();
      outcome();
    };
    const timer = setTimeout(() => finish(() => reject(new PdfTextError("PDF_TIMEOUT"))), timeoutMs);
    worker.once("message", (result: PdfText | { error: string }) =>
      finish(() => "error" in result ? reject(new PdfTextError("PDF_UNREADABLE")) : resolve(result)));
    worker.once("error", () => finish(() => reject(new PdfTextError("PDF_UNREADABLE"))));
    worker.once("exit", () => finish(() => reject(new PdfTextError("PDF_UNREADABLE"))));
  });
}

// pdf-parse joins pages as "\n\n" + page text; a page it could not read, or whose rendering threw, adds "\n\n" alone.
export function joinPages(pages: PdfText["pages"], render: (items: PdfTextItem[]) => string) {
  return pages.map(items => {
    if (!items) return "\n\n";
    try {
      return "\n\n" + render(items);
    } catch {
      return "\n\n";
    }
  }).join("");
}

// Per-page results; like pdf-parse, a page that could not be read or whose reader threw is left out.
export function mapPages<T>(pages: PdfText["pages"], read: (items: PdfTextItem[]) => T) {
  return pages.flatMap(items => {
    if (!items) return [];
    try {
      return [read(items)];
    } catch {
      return [];
    }
  });
}

// A PDF whose text layer holds fewer visible characters than this is treated as a scan.
const MIN_TEXT_LAYER_CHARS = 40;

// The text Nexus reads from a PDF: the text layer, and for customs forms, bilingual invoices, supplier layouts and
// Yilmaz documents also the layout rebuilt from the positions of the text items. Until 03.12.2026 the server parsed the
// PDF once more for that layout; now both come from one reading in the worker, with the same result.
export function pdfText(pdf: PdfText) {
  const text = pdf.text.trim();
  if (text.replace(/\s/g, "").length < MIN_TEXT_LAYER_CHARS) throw new NeedsOcrError("scan_pdf");
  if (isYilmazTable(text)) return text + YILMAZ_MARKER + JSON.stringify(mapPages(pdf.pages, yilmazPage));
  const layout = () => joinPages(pdf.pages, items => customsLayout(items) + "\n\f\n").trim();
  if (isYilmazCertificate(text)) return layout() || text;
  if (isCustomsForm(text) || isBilingualInvoice(text) || isSupplierLayout(text)) {
    return isCustomsForm(text) ? layout() || text : text + (isSupplierLayout(text) ? SUPPLIER_LAYOUT_MARKER : INVOICE_LAYOUT_MARKER) + layout();
  }
  return text;
}
