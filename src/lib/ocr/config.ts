// OCR configuration comes only from server environment variables. Nothing is sent to a provider
// unless OCR_PROVIDER names one *and* its credentials are present; the default is "disabled".
// Values are never logged or returned; callers get booleans and ids only.

import type { ReaderModels, ReaderPrice, ReaderTier } from "./providers/claude.ts";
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
// The model is chosen by how hard a document is (providers/claude.ts): each tier's model can be replaced by environment.
export const DOCUMENT_READER_DEFAULT_MODELS: Record<ReaderTier, string> = { fast: "claude-haiku-5-5", default: "claude-sonnet-5-5", heavy: "claude-opus-5-5" };
// Dollars per million tokens (platform.claude.com, 13.12.2026). Haiku 5.5 costs more above 100 000 prompt tokens; the
// text sent to it is cut well below that (MAX_SENT_TEXT_CHARS). A model missing here needs DOCUMENT_READER_PRICE_<TIER>.
export const READER_PRICES: Record<string, ReaderPrice> = {
  "claude-haiku-5-5": { input: 0.1, output: 0.5 },
  "claude-sonnet-5-5": { input: 2, output: 10 },
  "claude-opus-5-5": { input: 4, output: 20 },
  "claude-fable-5-2": { input: 8, output: 40 },
};
export type DocumentReaderConfig = { enabled: false; reason: string } | { enabled: true; apiKey: string; models: ReaderModels };

const TIER_ENV: Record<ReaderTier, string> = { fast: "FAST", default: "DEFAULT", heavy: "HEAVY" };

function readerPrice(value: string | undefined): ReaderPrice | null {
  const match = /^\s*(\d{1,4}(?:\.\d{1,4})?)\s*[,/]\s*(\d{1,4}(?:\.\d{1,4})?)\s*$/u.exec(value ?? "");
  if (!match) return null;
  const input = Number(match[1]), output = Number(match[2]);
  return input > 0 && output > 0 ? { input, output } : null;
}

export function loadDocumentReaderConfig(env: Env = process.env): DocumentReaderConfig {
  const off = (reason: string): DocumentReaderConfig => ({ enabled: false, reason: `Чтение документов через Claude не включено: ${reason}` });
  if ((env.DOCUMENT_READER ?? "").trim().toLowerCase() !== "claude") return off("переменная DOCUMENT_READER не задана");
  if (env.DOCUMENT_READER_ACKNOWLEDGE_DATA_TRANSFER !== "true") return off("не подтверждена передача документов (DOCUMENT_READER_ACKNOWLEDGE_DATA_TRANSFER)");
  const apiKey = (env.ANTHROPIC_API_KEY ?? "").trim();
  if (!apiKey) return off("не задан ключ ANTHROPIC_API_KEY");
  const models = {} as ReaderModels;
  for (const tier of ["fast", "default", "heavy"] as const) {
    const model = (env[`DOCUMENT_READER_MODEL_${TIER_ENV[tier]}`] ?? "").trim() || DOCUMENT_READER_DEFAULT_MODELS[tier];
    if (!/^[A-Za-z0-9][\w.:-]{0,59}$/u.test(model)) return off(`некорректное имя модели (DOCUMENT_READER_MODEL_${TIER_ENV[tier]})`);
    const configured = env[`DOCUMENT_READER_PRICE_${TIER_ENV[tier]}`];
    const price = configured ? readerPrice(configured) : READER_PRICES[model] ?? null;
    // Without a price the spending could not be counted in the budget: nothing is sent.
    if (!price) return off(`нет цены модели ${model} (DOCUMENT_READER_PRICE_${TIER_ENV[tier]}, «вход,выход» в долларах за миллион токенов)`);
    models[tier] = { model, price };
  }
  return { enabled: true, apiKey, models };
}

/** Limits of the Claude reader: up to 7 MB (an image of 7 MB is under 10 MB in base64); unless set explicitly, 20 pages,
 *  150 s per document (a model reads a page slower than an OCR engine, and a weak reading is read again by a stronger
 *  model) and 12 documents per run (it reads 4 at once). */
export function loadReaderLimits(env: Env = process.env): OcrLimits {
  const limits = loadOcrLimits(env);
  return {
    ...limits,
    maxPages: env.OCR_MAX_PAGES ? limits.maxPages : 20,
    timeoutMs: env.OCR_TIMEOUT_MS ? limits.timeoutMs : 150_000,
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
