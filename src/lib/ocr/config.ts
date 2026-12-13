// OCR configuration comes only from server environment variables. Nothing is sent to a provider
// unless OCR_PROVIDER names one *and* its credentials are present; the default is "disabled".
// Values are never logged or returned; callers get booleans and ids only.

import type { OcrLimits } from "./types.ts";

export type OcrProviderId = "disabled" | "google_vision" | "http";

export type OcrConfig =
  | { provider: "disabled"; reason: string; limits: OcrLimits }
  | { provider: "google_vision"; apiKey: string; limits: OcrLimits }
  | { provider: "http"; endpoint: string; token: string; limits: OcrLimits };

type Env = Record<string, string | undefined>;

const clampInt = (value: string | undefined, fallback: number, min: number, max: number) => {
  const parsed = Number(value);
  if (!value || !Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, Math.floor(parsed)));
};

// 7 MB (owner decision 13.12.2026: a carrier's scan of 4.4 MB from Drive was not read). Google Vision takes the file
// inline as base64 in a JSON request of at most 10 MB: 7 MB becomes about 9.3 MB. Documents from a computer are still
// at most 4 MB; from the Drive folder up to 15 MB, so a larger scan is refused here with a clear message.
export const HARD_MAX_FILE_BYTES = 7 * 1024 * 1024;
// The own OCR service (services/ocr) accepts 4 MB by default (OCR_SERVICE_MAX_FILE_BYTES, request cap 6 MB).
export const HTTP_MAX_FILE_BYTES = 4 * 1024 * 1024;

export function loadOcrLimits(env: Env): OcrLimits {
  return {
    maxFileBytes: clampInt(env.OCR_MAX_FILE_BYTES, HARD_MAX_FILE_BYTES, 1024, HARD_MAX_FILE_BYTES),
    maxPages: clampInt(env.OCR_MAX_PAGES, 5, 1, 10),
    maxPixels: clampInt(env.OCR_MAX_PIXELS, 40_000_000, 100_000, 100_000_000),
    timeoutMs: clampInt(env.OCR_TIMEOUT_MS, 30_000, 2_000, 120_000),
    maxDocumentsPerRun: clampInt(env.OCR_MAX_DOCUMENTS_PER_RUN, 5, 1, 20),
    maxAttempts: clampInt(env.OCR_MAX_ATTEMPTS, 3, 1, 10),
    leaseSeconds: clampInt(env.OCR_LEASE_SECONDS, 300, 30, 3600),
    runBudgetMs: clampInt(env.OCR_RUN_BUDGET_MS, 100_000, 5_000, 280_000),
  };
}

// Documents of a shipment read by Claude (owner decision 13.12.2026). Separate from OCR_PROVIDER on purpose: the Drive
// catalog and the reading of a first page on import keep the configured OCR service, so the whole archive is not sent.
export const DOCUMENT_READER_DEFAULT_MODEL = "claude-opus-5-5";
export type DocumentReaderConfig = { enabled: false; reason: string } | { enabled: true; apiKey: string; model: string };

export function loadDocumentReaderConfig(env: Env = process.env): DocumentReaderConfig {
  if ((env.DOCUMENT_READER ?? "").trim().toLowerCase() !== "claude") return { enabled: false, reason: "Чтение документов через Claude не включено: переменная DOCUMENT_READER не задана" };
  if (env.DOCUMENT_READER_ACKNOWLEDGE_DATA_TRANSFER !== "true") return { enabled: false, reason: "Чтение документов через Claude не включено: не подтверждена передача документов (DOCUMENT_READER_ACKNOWLEDGE_DATA_TRANSFER)" };
  const apiKey = (env.ANTHROPIC_API_KEY ?? "").trim();
  const model = (env.DOCUMENT_READER_MODEL ?? "").trim() || DOCUMENT_READER_DEFAULT_MODEL;
  if (!apiKey) return { enabled: false, reason: "Чтение документов через Claude не включено: не задан ключ ANTHROPIC_API_KEY" };
  if (!/^[\w.:-]{1,60}$/.test(model)) return { enabled: false, reason: "Чтение документов через Claude не включено: некорректное имя модели" };
  return { enabled: true, apiKey, model };
}

/** Limits of the Claude reader: up to 7 MB (an image of 7 MB is under 10 MB in base64); unless set explicitly, 90 s per
 *  document (a model reads a page slower than an OCR engine) and 12 documents per run (it reads 4 at once). */
export function loadReaderLimits(env: Env = process.env): OcrLimits {
  const limits = loadOcrLimits(env);
  return {
    ...limits,
    timeoutMs: env.OCR_TIMEOUT_MS ? limits.timeoutMs : 90_000,
    maxDocumentsPerRun: env.OCR_MAX_DOCUMENTS_PER_RUN ? limits.maxDocumentsPerRun : 12,
  };
}

export function loadOcrConfig(env: Env = process.env): OcrConfig {
  const limits = loadOcrLimits(env);
  const requested = (env.OCR_PROVIDER ?? "").trim().toLowerCase();
  const disabled = (reason: string): OcrConfig => ({ provider: "disabled", reason, limits });

  if (!requested || requested === "disabled" || requested === "off") return disabled("OCR не включён: переменная OCR_PROVIDER не задана");
  // A second, explicit switch: choosing a provider is not enough to start sending personal documents.
  if (env.OCR_ACKNOWLEDGE_DATA_TRANSFER !== "true") return disabled("OCR не включён: не подтверждена передача документов (OCR_ACKNOWLEDGE_DATA_TRANSFER)");

  if (requested === "google_vision") {
    const apiKey = (env.OCR_GOOGLE_VISION_API_KEY ?? "").trim();
    return apiKey ? { provider: "google_vision", apiKey, limits } : disabled("OCR не включён: не задан ключ провайдера");
  }
  if (requested === "http") {
    const endpoint = (env.OCR_HTTP_ENDPOINT ?? "").trim();
    const token = (env.OCR_HTTP_TOKEN ?? "").trim();
    if (!endpoint || !token) return disabled("OCR не включён: не заданы адрес и токен сервиса распознавания");
    let url: URL;
    try { url = new URL(endpoint); } catch { return disabled("OCR не включён: некорректный адрес сервиса распознавания"); }
    if (url.protocol !== "https:") return disabled("OCR не включён: адрес сервиса распознавания должен быть https");
    if (url.username || url.password) return disabled("OCR не включён: адрес сервиса не должен содержать учётные данные");
    return { provider: "http", endpoint: url.toString(), token, limits: { ...limits, maxFileBytes: Math.min(limits.maxFileBytes, HTTP_MAX_FILE_BYTES) } };
  }
  return disabled(`OCR не включён: неизвестный провайдер «${requested.slice(0, 40)}»`);
}

/** What the interface may show: never keys, tokens or endpoints. */
export const describeOcrConfig = (config: OcrConfig) => config.provider === "disabled"
  ? { enabled: false as const, provider: "disabled" as const, reason: config.reason }
  : { enabled: true as const, provider: config.provider, reason: "" };
