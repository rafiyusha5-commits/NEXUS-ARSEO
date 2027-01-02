// The assistant's business time zone. Kazakhstan is UTC+5 since 2024-03-01; Aqtobe is the main
// warehouse. The database function private.agent_local_date() uses the same zone.
export const AGENT_TIME_ZONE = "Asia/Aqtobe";

const RECORD_DATE = /^(20\d{2})-(\d{2})-(\d{2})$/;
const RECORD_MOMENT = /^20\d{2}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,6})?)?(?:Z|[+-]\d{2}:\d{2})$/;
const MOMENT_FORMAT = new Intl.DateTimeFormat("ru-RU", { timeZone: AGENT_TIME_ZONE, day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });

/**
 * A field of a record that holds nothing but a date or a moment as the database writes them: «05.11.2026»,
 * «05.11.2026, 13:00». The masking read 2026-11-05 as eight digits in a row and hid it as a document number
 * (02.01.2027). Anything else — text around the date, an impossible day, a year before 2000 — is null and is masked.
 */
export function recordDateText(value: string): string | null {
  const date = RECORD_DATE.exec(value);
  if (date) {
    const at = new Date(`${value}T00:00:00Z`);
    return !Number.isNaN(at.getTime()) && at.toISOString().startsWith(value) ? `${date[3]}.${date[2]}.${date[1]}` : null;
  }
  return RECORD_MOMENT.test(value) && !Number.isNaN(Date.parse(value)) ? MOMENT_FORMAT.format(new Date(value)) : null;
}
