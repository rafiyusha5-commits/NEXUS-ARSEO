import { timingSafeEqual } from "node:crypto";
import { PublicError } from "../errors/public-message.ts";

// Official rates of the National Bank of Kazakhstan (docs/national-bank-rates.md). This module downloads and reads them;
// what may be added to Nexus is decided by the database (202612220200_national_bank_rates.sql). An answer that is not
// understood is refused: a wrong rate would quietly change the cost and the prices.

const FEED = "https://nationalbank.kz/rss/get_rates.cfm";
const MAX_ANSWER_CHARS = 500_000;
export const MAX_PERIOD_DAYS = 31;
/** Days the daily request looks back: a day the bank's site was down is made up for later. */
export const SCHEDULE_DAYS = 7;

export type OfficialRate = { code: string; rate_date: string; rate: number };
export type FailReason = "unavailable" | "unreadable" | "other_day" | "not_published";
export type FailedDay = { day: string; reason: FailReason };
export type LoadResult = { added: number; same: number; different: { code: string; rate_date: string; saved: number; bank: number }[] };

export class NationalBankError extends Error {
  readonly reason: FailReason;
  constructor(reason: FailReason) { super(`NATIONAL_BANK_${reason.toUpperCase()}`); this.reason = reason; }
}

const tag = (xml: string, name: string) => new RegExp(`<${name}>\\s*(?:<!\\[CDATA\\[)?([^<\\]]*?)(?:\\]\\]>)?\\s*</${name}>`, "i").exec(xml)?.[1].trim();
const bankDay = (day: string) => day.split("-").reverse().join(".");

/** Tenge per one unit of each asked currency on the asked day. */
export function parseNationalBankRates(xml: string, codes: readonly string[], day: string): OfficialRate[] {
  if (!/<rates>/i.test(xml)) throw new NationalBankError("unreadable");
  const start = xml.search(/<item>/i);
  const date = tag(start < 0 ? xml : xml.slice(0, start), "date");
  if (!date || !/^\d{2}\.\d{2}\.\d{4}$/.test(date)) throw new NationalBankError("unreadable");
  if (date !== bankDay(day)) throw new NationalBankError("other_day");
  const rates = new Map<string, OfficialRate>();
  for (const [block] of xml.matchAll(/<item>[\s\S]*?<\/item>/gi)) {
    const code = tag(block, "title")?.toUpperCase();
    if (!code || !codes.includes(code)) continue;
    const value = tag(block, "description") ?? "", quant = tag(block, "quant") ?? "";
    if (rates.has(code) || !/^\d{1,9}(?:[.,]\d{1,6})?$/.test(value) || !/^[1-9]\d{0,5}$/.test(quant)) throw new NationalBankError("unreadable");
    const rate = Number((Number(value.replace(",", ".")) / Number(quant)).toFixed(6));
    if (!(rate > 0)) throw new NationalBankError("unreadable");
    rates.set(code, { code, rate_date: day, rate });
  }
  if (!rates.size) throw new NationalBankError("not_published");
  return codes.flatMap((code) => rates.get(code) ?? []);
}

async function loadDay(day: string, codes: readonly string[], fetcher: typeof fetch, signal: AbortSignal): Promise<OfficialRate[]> {
  let text: string;
  try {
    const response = await fetcher(`${FEED}?fdate=${bankDay(day)}`, { signal, cache: "no-store", headers: { accept: "application/xml,text/xml" } });
    const host = response.url ? new URL(response.url) : null;
    if (!response.ok || (host && (host.protocol !== "https:" || !/(^|\.)nationalbank\.kz$/.test(host.hostname)))) throw new Error("status");
    text = await response.text();
  } catch { throw new NationalBankError("unavailable"); }
  if (text.length > MAX_ANSWER_CHARS) throw new NationalBankError("unreadable");
  return parseNationalBankRates(text, codes, day);
}

/** Downloads the days three at a time within one deadline; a day that fails does not take the others with it. */
export async function loadNationalBankDays(
  days: readonly string[], codes: readonly string[], fetcher: typeof fetch = fetch, { deadlineMs = 40_000, requestMs = 10_000 } = {},
): Promise<{ rates: OfficialRate[]; failed: FailedDay[] }> {
  const deadline = AbortSignal.timeout(deadlineMs);
  const queue = [...days], rates: OfficialRate[] = [], failed: FailedDay[] = [];
  const worker = async () => {
    for (let day = queue.shift(); day; day = queue.shift()) {
      if (deadline.aborted) { failed.push({ day, reason: "unavailable" }); continue; }
      try { rates.push(...await loadDay(day, codes, fetcher, AbortSignal.any([deadline, AbortSignal.timeout(requestMs)]))); }
      catch (error) { failed.push({ day, reason: error instanceof NationalBankError ? error.reason : "unreadable" }); }
    }
  };
  await Promise.all([worker(), worker(), worker()]);
  return {
    rates: rates.sort((a, b) => a.rate_date.localeCompare(b.rate_date) || a.code.localeCompare(b.code)),
    failed: failed.sort((a, b) => a.day.localeCompare(b.day)),
  };
}

/** The days of the form, or an error the employee can read. */
export function nationalBankPeriod(from: string, to: string, today: string): string[] {
  const day = (value: string) => {
    const time = /^\d{4}-\d{2}-\d{2}$/.test(value) ? Date.parse(`${value}T00:00:00Z`) : NaN;
    return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === value ? time : NaN;
  };
  const first = day(from), last = day(to);
  if (Number.isNaN(first) || Number.isNaN(last)) throw new PublicError("Укажите даты «с» и «по»");
  if (first > last) throw new PublicError("Дата «с» должна быть не позже даты «по»");
  if (to > today) throw new PublicError("Курсы загружаются не позже сегодняшнего дня");
  const count = Math.round((last - first) / 86_400_000) + 1;
  if (count > MAX_PERIOD_DAYS) throw new PublicError(`За один раз — не больше ${MAX_PERIOD_DAYS} дней`);
  return Array.from({ length: count }, (_, index) => new Date(first + index * 86_400_000).toISOString().slice(0, 10));
}

const number = (value: number) => Number(value).toLocaleString("ru-RU", { maximumFractionDigits: 6 });

const listDays = (days: string[]) => days.length > 4 ? `${bankDay(days[0])} — ${bankDay(days[days.length - 1])} (дней: ${days.length})` : days.map(bankDay).join(", ");

/** `result` is null when not a single rate came; `absent` are currencies of Nexus the bank did not name on any day. */
export function describeNationalBankLoad(result: LoadResult | null, failed: readonly FailedDay[], absent: readonly string[] = []): string {
  const days = (reasons: FailReason[]) => failed.filter((item) => reasons.includes(item.reason)).map((item) => item.day);
  const parts = [!result ? "Курсы Нацбанка не загружены." : result.added ? `Курсы Нацбанка загружены. Новых: ${result.added}.` : "Курсы Нацбанка за эти дни уже есть, новых нет."];
  if (result?.different.length) {
    const shown = result.different.slice(0, 4).map((item) => `${item.code} за ${bankDay(item.rate_date)}: в Nexus ${number(item.saved)}, у Нацбанка ${number(item.bank)}`);
    const rest = result.different.length - shown.length;
    parts.push(`Отличаются от уже внесённых и не менялись: ${shown.join("; ")}${rest ? ` и ещё ${rest}` : ""}.`);
  }
  const missing = days(["not_published", "other_day"]), lost = days(["unavailable"]), unreadable = days(["unreadable"]);
  if (missing.length) parts.push(`Нацбанк ещё не опубликовал: ${listDays(missing)}.`);
  if (lost.length) parts.push(`Сайт Нацбанка не ответил: ${listDays(lost)}. Попробуйте позже или внесите курс вручную.`);
  if (unreadable.length) parts.push(`Ответ Нацбанка не удалось прочитать: ${listDays(unreadable)}. Внесите курс вручную и сообщите администратору.`);
  if (result && absent.length) parts.push(`Нет в списке Нацбанка: ${absent.join(", ")}.`);
  return parts.join(" ");
}

/** The daily request carries CRON_SECRET (Vercel sends it as a bearer token); without the setting nothing is accepted. */
export function authorizedSchedule(header: string | null, secret: string | undefined): boolean {
  if (!secret || secret.length < 16 || !header) return false;
  const given = Buffer.from(header), expected = Buffer.from(`Bearer ${secret}`);
  return given.length === expected.length && timingSafeEqual(given, expected);
}
