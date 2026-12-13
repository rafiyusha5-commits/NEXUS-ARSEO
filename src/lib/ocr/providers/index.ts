import type { DocumentReaderConfig, OcrConfig } from "../config.ts";
import type { OcrProvider } from "../types.ts";
import { GoogleVisionProvider } from "./google-vision.ts";
import { HttpOcrProvider } from "./http.ts";
import { ClaudeDocumentReader, type ReaderLedger } from "./claude.ts";

/** Returns the configured provider, or null when OCR is disabled: callers must then send nothing anywhere. */
export function createOcrProvider(config: OcrConfig, fetcher: typeof fetch = fetch): OcrProvider | null {
  if (config.provider === "google_vision") return new GoogleVisionProvider(config.apiKey, fetcher);
  if (config.provider === "http") return new HttpOcrProvider(config.endpoint, config.token, fetcher);
  return null;
}

/** The Claude reader of shipment documents, or null when it is not switched on (then the OCR provider reads scans).
 *  Every call it makes is counted in the assistant's budget through the employee's ledger. */
export function createDocumentReader(config: DocumentReaderConfig, ledger: ReaderLedger): OcrProvider | null {
  return config.enabled ? new ClaudeDocumentReader(config.apiKey, config.models, ledger) : null;
}
