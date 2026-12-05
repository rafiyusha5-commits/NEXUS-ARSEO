// The answer read aloud (owner decision of 05.12.2026, docs/ai-assistant.md «Ответ голосом»): a short text built by code
// from the answer already on the screen, never a new text from the model. Verified data comes first and is said as
// data; the model's explanation is said as an explanation that was not checked. Contacts, phones, e-mails and codes are
// not read out: the office hears what the employee hears. Shared by the browser and the tests.
import type { AgentAnswer } from "./types.ts";

const MAX_FACTS = 3;
const MAX_VALUES = 4;
const MAX_VALUE = 160;
const MAX_COMMENTARY = 400;
export const MAX_SPOKEN = 1200;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MONTHS = ["января", "февраля", "марта", "апреля", "мая", "июня", "июля", "августа", "сентября", "октября", "ноября", "декабря"];

/** «1 запись», «2 записи», «5 записей». */
export function records(count: number) {
  const tens = count % 100, units = count % 10;
  const word = tens >= 11 && tens <= 14 ? "записей" : units === 1 ? "запись" : units >= 2 && units <= 4 ? "записи" : "записей";
  return `${count} ${word}`;
}

// What a speech engine reads badly, written the way a person says it: dates as «5 декабря 2026», no markup or links.
function speakable(text: string) {
  return text
    .replace(/\b(\d{4})-(\d{2})-(\d{2})(?:[T ]\d{2}:\d{2}(?::\d{2})?(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})?)?\b/g, (date, year: string, month: string, day: string) =>
      Number(month) >= 1 && Number(month) <= 12 ? `${Number(day)} ${MONTHS[Number(month) - 1]} ${year}` : date)
    .replace(/\b(\d{2})\.(\d{2})\.(\d{4})\b/g, (date, day: string, month: string, year: string) =>
      Number(month) >= 1 && Number(month) <= 12 ? `${Number(day)} ${MONTHS[Number(month) - 1]} ${year}` : date)
    .replace(/https?:\/\/\S+/g, "")
    .replace(/[*_`#>|]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

// At most `max` characters, cut at the end of a sentence or a word.
function clip(text: string, max: number) {
  if (text.length <= max) return text;
  const cut = text.slice(0, max);
  const sentence = Math.max(cut.lastIndexOf(". "), cut.lastIndexOf("! "), cut.lastIndexOf("? "));
  if (sentence > max / 2) return cut.slice(0, sentence + 1);
  const word = cut.lastIndexOf(" ");
  return `${(word > max / 2 ? cut.slice(0, word) : cut).replace(/[,;:\s]+$/, "")}…`;
}

const sentence = (text: string) => {
  const trimmed = text.replace(/[\s:;,—–-]+$/, "");
  return /[.!?…]$/.test(trimmed) ? trimmed : `${trimmed}.`;
};

/** The text read aloud for an answer; empty when there is nothing to read. */
export function spokenAnswer(answer: AgentAnswer): string {
  const parts: string[] = [];
  if (answer.operationIntent) parts.push("Предложение операции подготовлено. Проверьте и подтвердите его на экране.");
  const facts = answer.facts.slice(0, MAX_FACTS).map(fact => {
    const values = fact.values
      .filter(value => value.kind !== "protected" && !UUID.test(value.value.trim()) && value.value.trim())
      .slice(0, MAX_VALUES)
      .map(value => `${speakable(value.label)}: ${clip(speakable(value.value), MAX_VALUE)}`);
    return sentence([speakable(fact.subject), values.join("; ")].filter(Boolean).join(". "));
  });
  if (facts.length) parts.push(...facts);
  else if (!answer.operationIntent) parts.push("Проверенных данных в ответе нет.");
  if (answer.facts.length > MAX_FACTS) parts.push(`Ещё ${records(answer.facts.length - MAX_FACTS)} — на экране.`);
  const commentary = answer.commentary.find(item => item.text.trim());
  if (commentary) parts.push(`${commentary.kind === "assumption" ? "Предположение модели, не проверено" : "Пояснение модели, не проверено"}: ${sentence(clip(speakable(commentary.text), MAX_COMMENTARY))}`);
  if (answer.limitations.length || answer.rejected.length) parts.push("Ответ неполный, подробности на экране.");
  return clip(parts.join(" "), MAX_SPOKEN);
}

/**
 * The text in pieces of at most `max` characters, at sentence ends where it can: browsers stop reading a long piece
 * part-way on some systems, and the pieces also let the reading be stopped between them at once.
 */
export function speechChunks(text: string, max = 220): string[] {
  const chunks: string[] = [];
  let rest = text.trim();
  while (rest.length > max) {
    const cut = rest.slice(0, max);
    const at = Math.max(cut.lastIndexOf(". "), cut.lastIndexOf("! "), cut.lastIndexOf("? "), cut.lastIndexOf("; "));
    const end = at > max / 3 ? at + 1 : cut.lastIndexOf(" ") > max / 3 ? cut.lastIndexOf(" ") : max;
    chunks.push(rest.slice(0, end).trim());
    rest = rest.slice(end).trim();
  }
  if (rest) chunks.push(rest);
  return chunks;
}
