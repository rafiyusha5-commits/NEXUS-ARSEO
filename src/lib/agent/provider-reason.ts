// Why OpenAI refused a request, for an answer the employee can act on (05.12.2026: the bot said only «Сервис модели
// недоступен» while the real cause was an exhausted credit balance). Only the HTTP status and OpenAI's error code and
// type are read; the message text of the body is never shown or logged. The stored error code of the run stays the
// same (AGENT_PROVIDER_ERROR / AGENT_SPEECH_ERROR), so the database is not involved.

export type ProviderReason = "quota" | "rate_limit" | "access" | "model";

const QUOTA_CODES = new Set(["insufficient_quota", "credit_balance_exhausted", "billing_hard_limit_reached", "billing_not_active"]);

/** The reason of a refused request from its status and (the start of) its body; undefined when it is not one of these. */
export function providerReason(status: number, body: string): ProviderReason | undefined {
  let code = "", type = "";
  try {
    const error = (JSON.parse(body.slice(0, 8192)) as { error?: { code?: unknown; type?: unknown } } | null)?.error;
    if (error && typeof error === "object") {
      code = typeof error.code === "string" ? error.code : "";
      type = typeof error.type === "string" ? error.type : "";
    }
  } catch {
    // Not JSON: only the status counts.
  }
  if (QUOTA_CODES.has(code) || QUOTA_CODES.has(type)) return "quota";
  if (status === 429) return "rate_limit";
  if (status === 401 || status === 403) return "access";
  if (status === 404 && code === "model_not_found") return "model";
  return undefined;
}

/** Reads the start of an error body without failing: an unreadable body is an empty one. */
export async function errorBody(response: Response): Promise<string> {
  try {
    return (await response.text()).slice(0, 8192);
  } catch {
    return "";
  }
}

/** What the employee is told about a refused question. The question is returned in every case. */
export const PROVIDER_REASON_TEXT: Record<ProviderReason, string> = {
  quota: "Ассистент не может ответить: у OpenAI закончился оплаченный баланс. Сообщите администратору — нужно пополнить баланс OpenAI. Вопрос не засчитан.",
  rate_limit: "OpenAI временно ограничил число запросов. Вопрос не засчитан, повторите через минуту.",
  access: "Ассистент не может ответить: OpenAI не принял ключ ассистента. Сообщите администратору — нужно проверить ключ OpenAI. Вопрос не засчитан.",
  model: "Ассистент не может ответить: модель, указанная в настройках, недоступна в OpenAI. Сообщите администратору. Вопрос не засчитан.",
};

/** The same for a recording that could not be recognized. */
export const VOICE_QUOTA_TEXT = "Голос не распознан: у OpenAI закончился оплаченный баланс. Сообщите администратору — нужно пополнить баланс OpenAI. Пока можно написать вопрос текстом.";
