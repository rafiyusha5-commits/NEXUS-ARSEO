import "server-only";
import { PDFDocument } from "pdf-lib";
import { extractDocumentText } from "@/lib/document-extraction/text";
import { readPdfText } from "@/lib/document-extraction/pdf-text";
import { classifyDocumentText, type TypeSuggestion } from "@/lib/google/document-classify";
import { loadOcrConfig } from "@/lib/ocr/config";
import { createOcrProvider } from "@/lib/ocr/providers";

// The text of each page of a document (owner decision 09.12.2026): the text layer of a PDF when it has one, otherwise
// each page is sent to the configured OCR service on its own, so a scan of several documents can be told apart page by
// page. Nothing is sent anywhere when OCR is not configured. Nothing is stored here.

export type PageText = { page: number; text: string | null };
export type PageReading = { pageCount: number; pages: PageText[]; by: "text" | "ocr" | "none" };

const LANGUAGES = ["ru", "kk", "en"];
const MIN_TEXT_CHARS = 40;
const OCR_PARALLEL = 3;
const visible = (text: string) => text.replace(/\s/g, "").length;

async function ocrPage(bytes: Uint8Array, kind: "pdf" | "jpeg" | "png", mimeType: string, signal: AbortSignal) {
  const config = loadOcrConfig();
  const provider = createOcrProvider(config);
  if (!provider) return null;
  const controller = new AbortController();
  const stop = () => controller.abort();
  signal.addEventListener("abort", stop, { once: true });
  const timer = setTimeout(stop, config.limits.timeoutMs);
  try {
    const result = await provider.recognize({ bytes, kind, mimeType, maxPages: 1, languageHints: LANGUAGES }, { signal: controller.signal });
    return result.text;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
    signal.removeEventListener("abort", stop);
  }
}

/** One page of a PDF as a PDF of its own. */
export async function pdfPages(bytes: Uint8Array, pages: number[]) {
  const source = await PDFDocument.load(bytes);
  const target = await PDFDocument.create();
  for (const page of await target.copyPages(source, pages.map(number => number - 1))) target.addPage(page);
  return new Uint8Array(await target.save());
}

export async function pdfPageCount(bytes: Uint8Array) {
  return (await PDFDocument.load(bytes)).getPageCount();
}

/** Reads up to `maxPages` pages. `ocr: false` reads only what needs no OCR service. */
export async function readPages(bytes: Uint8Array, mimeType: string, options: { maxPages: number; ocr: boolean; signal: AbortSignal; firstPage?: number }): Promise<PageReading> {
  const first = Math.max(1, options.firstPage ?? 1);
  if (mimeType === "application/pdf") {
    let layer: string[] | null = null;
    try {
      const pdf = await readPdfText(bytes);
      const texts = pdf.pages.map(items => items ? items.map(item => item.str).join(" ") : "");
      if (visible(texts.join("")) >= MIN_TEXT_CHARS) layer = texts;
    } catch { /* unreadable text layer: treat as a scan */ }
    if (layer) return { pageCount: layer.length, by: "text", pages: layer.slice(first - 1, first - 1 + options.maxPages).map((text, index) => ({ page: first + index, text: visible(text) ? text : null })) };
    const pageCount = await pdfPageCount(bytes);
    if (!options.ocr) return { pageCount, by: "none", pages: [] };
    // A few pages at a time: a ten-page scan is read in the time of four pages, without flooding the OCR service.
    const numbers = Array.from({ length: Math.max(0, Math.min(pageCount, first - 1 + options.maxPages) - first + 1) }, (_, index) => first + index);
    const pages: PageText[] = [];
    for (let index = 0; index < numbers.length; index += OCR_PARALLEL) {
      options.signal.throwIfAborted();
      pages.push(...await Promise.all(numbers.slice(index, index + OCR_PARALLEL).map(async page => ({ page, text: await ocrPage(await pdfPages(bytes, [page]), "pdf", "application/pdf", options.signal) }))));
    }
    return { pageCount, by: pages.some(page => page.text) ? "ocr" : "none", pages };
  }
  if (first > 1) return { pageCount: 1, by: "none", pages: [] };
  if (mimeType === "image/jpeg" || mimeType === "image/png") {
    if (!options.ocr) return { pageCount: 1, by: "none", pages: [] };
    const text = await ocrPage(bytes, mimeType === "image/png" ? "png" : "jpeg", mimeType, options.signal);
    return { pageCount: 1, by: text ? "ocr" : "none", pages: [{ page: 1, text }] };
  }
  try {
    return { pageCount: 1, by: "text", pages: [{ page: 1, text: await extractDocumentText(bytes, mimeType) }] };
  } catch {
    return { pageCount: 1, by: "none", pages: [] };
  }
}

/** The kind of a whole file by its first pages that say what they are (the title is on the first page). */
export async function detectFileKind(bytes: Uint8Array, mimeType: string, options: { ocr: boolean; signal: AbortSignal }): Promise<{ suggestion: TypeSuggestion | null; reading: PageReading }> {
  const reading = await readPages(bytes, mimeType, { maxPages: 1, ocr: options.ocr, signal: options.signal });
  const own = (pages: PageText[]) => pages.map(page => page.text ? classifyDocumentText(page.text) : null).find(Boolean) ?? null;
  let suggestion = own(reading.pages);
  // A cover sheet or a blank first page: the second page says what the file is.
  if (!suggestion && reading.pageCount > 1 && reading.by !== "none") suggestion = own((await readPages(bytes, mimeType, { maxPages: 1, firstPage: 2, ocr: options.ocr, signal: options.signal })).pages);
  return { suggestion, reading };
}
