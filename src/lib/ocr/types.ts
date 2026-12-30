// OCR provider abstraction. Business logic (classification, field rules, review, idempotency) talks
// only to these types, so a provider can be replaced by another implementation without touching it.

export type OcrFileKind = "pdf" | "jpeg" | "png";

export type OcrInput = {
  bytes: Uint8Array;
  kind: OcrFileKind;
  mimeType: string;
  /** Pages the provider is allowed to read (already validated against the configured limit). */
  maxPages: number;
  languageHints: string[];
  /** What the employee filed the document as (source kind); a reader may use it as a hint. */
  kindHint?: string;
  /** Pages counted when the file was validated. */
  pageCount?: number;
  /** The text layer of a PDF whose text the rules found nothing in: a reader may read this text instead of the file. */
  text?: string;
};

export type OcrWord = { text: string; confidence: number };

export type OcrResult = {
  text: string;
  /** Pages actually read. */
  pageCount: number;
  /** Mean confidence 0..1 over the whole document when the provider reports it. */
  confidence: number | null;
  /** Word-level confidences used to score extracted fields. May be empty. */
  words: OcrWord[];
  /** Fields read by a reader that understands the document (Claude), instead of the text rules. */
  read?: ReadDocument;
  /** Models of such a reader that were asked, in order, and the one whose reading was kept. */
  models?: { asked: string[]; kept: string };
};

/** One requisite as the reader saw it: `certain` is false when the print, handwriting or stamp was hard to read. */
export type ReadField = { key: string; value: string; certain: boolean };
export type ReadCardField = { key: "document_number" | "document_date" | "valid_until" | "amount"; value: string; currency: string; certain: boolean };
/**
 * One goods line of an invoice (owner decision 16.12.2026: the goods of a shipment come from the invoice). Numbers are
 * plain strings with a dot («1250.5»); an empty string is a value the line does not show.
 */
export type ReadLine = { sku: string; ean: string; name: string; quantity: string; unit: string; unitPrice: string; amount: string; certain: boolean };
/**
 * One batch line of a packing list, a delivery note or a warehouse receiving sheet (owner request 30.12.2026): numbers
 * are plain strings, dates are ISO, an empty string is a value the line does not show.
 */
export type ReadLot = {
  sku: string; ean: string; name: string; order: string; quantity: string; boxes: string; pallets: string;
  batch: string; manufactured: string; expiry: string; fact: string; remark: string; certain: boolean;
};
export type ReadDocument = {
  kind: string; fields: ReadField[]; card: ReadCardField[]; language: "ru" | "kk" | "en" | "other" | null; lines?: ReadLine[];
  lots?: ReadLot[];
  /** Total number of pieces printed under the batch lines. */
  lotsTotal?: string;
};

export type OcrErrorCode =
  | "disabled" // no provider configured: nothing is sent anywhere
  | "unsupported" // format the provider path does not handle
  | "too_large"
  | "too_many_pages"
  | "invalid_file"
  | "timeout"
  | "provider_error" // provider replied with an error or an unusable body
  | "empty"; // provider read the file but found no text

/** Errors carry a user-safe Russian message. Raw provider bodies are never exposed. */
export class OcrError extends Error {
  readonly code: OcrErrorCode;
  /** Whether trying again can help (timeouts, provider outages) as opposed to a bad file. */
  readonly retryable: boolean;
  constructor(code: OcrErrorCode, message: string, retryable = false) {
    super(message);
    this.name = "OcrError";
    this.code = code;
    this.retryable = retryable;
  }
}

export interface OcrProvider {
  /** Stable short id stored with every result, e.g. "google_vision". */
  readonly id: string;
  /** Version of the integration and engine; a change makes stored results eligible for re-recognition. */
  readonly version: string;
  recognize(input: OcrInput, options: { signal: AbortSignal }): Promise<OcrResult>;
}

export type OcrLimits = {
  maxFileBytes: number;
  maxPages: number;
  /** Width × height in pixels for images. */
  maxPixels: number;
  timeoutMs: number;
  /** Documents sent to the provider in one recognition run. */
  maxDocumentsPerRun: number;
  /** Attempts for one document version + provider version before it needs a reviewer's retry. */
  maxAttempts: number;
  /** A running job older than this is considered abandoned and may be taken over. */
  leaseSeconds: number;
  /** Wall-clock budget of one recognition run; documents beyond it wait for the next run. */
  runBudgetMs: number;
};

/** Raised by the text reader for a file that has no readable text layer (scan or photo): it is a candidate for OCR. */
export class NeedsOcrError extends Error {
  readonly reason: "scan_pdf" | "image";
  constructor(reason: "scan_pdf" | "image") {
    super(reason === "scan_pdf" ? "В PDF нет текстового слоя" : "Изображение требует распознавания");
    this.name = "NeedsOcrError";
    this.reason = reason;
  }
}
