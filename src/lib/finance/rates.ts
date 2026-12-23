// Exchange rates on the screen «Расходы и себестоимость» (owner decision 23.12.2026, docs/national-bank-rates.md): what
// the row of rates, the chart, the table by day and the recalculation on a date show. Rates are to the tenge. Which
// rate an expense gets is decided by the database (private.finance_rate); rateOn repeats that rule for the screen.
import { calendarDaysBetween } from "../dates/business-day.ts";
import { plural } from "../documents/todo-list.ts";
import { currencySign } from "../ui/format.ts";

export type Rate = { code: string; /** YYYY-MM-DD */ day: string; rate: number; bank: boolean };
export type RateDay = { day: string; official: Readonly<Record<string, number>>; bank: Readonly<Record<string, number>> };
/** The latest official rate and its change since the one before. */
export type LatestRate = { rate: number; day: string; change: { by: number; since: string } | null };

const NAMES: Readonly<Record<string, string>> = { EUR: "Евро", RUB: "Рубль", USD: "Доллар", CNY: "Юань" };
/** The rate a purchase or a payment is usually checked by goes first. */
const ORDER = ["EUR", "USD", "RUB"];
export const currencyName = (code: string) => NAMES[code] ?? code;
export function byImportance(a: string, b: string): number {
  const at = (code: string) => { const index = ORDER.indexOf(code); return index < 0 ? ORDER.length : index; };
  return at(a) - at(b) || a.localeCompare(b);
}

/** «496,52», «0,0123»: two digits after the comma, more only where the rate has them. */
export const rateText = (value: number) => value.toLocaleString("ru-RU", { minimumFractionDigits: 2, maximumFractionDigits: 4 });

/** The rate Nexus takes for a date: the last one not later than it; a bank's rate of the same day comes before the official. */
export function rateOn(rates: readonly Rate[], code: string, day: string): Rate | null {
  let found: Rate | null = null;
  for (const rate of rates) {
    if (rate.code !== code || rate.day > day) continue;
    if (!found || rate.day > found.day || (rate.day === found.day && rate.bank && !found.bank)) found = rate;
  }
  return found;
}

/** Official rates of a currency, the earliest first. */
export function officialRates(rates: readonly Rate[], code: string): Rate[] {
  return rates.filter(rate => rate.code === code && !rate.bank).sort((a, b) => a.day.localeCompare(b.day));
}

export function latestRate(rates: readonly Rate[], code: string): LatestRate | null {
  const list = officialRates(rates, code), last = list.at(-1), before = list.at(-2);
  if (!last) return null;
  return { rate: last.rate, day: last.day, change: before ? { by: round(last.rate - before.rate, 4), since: before.day } : null };
}

/** The latest day with an official rate of any currency. */
export function latestOfficialDay(rates: readonly Rate[]): string | null {
  return rates.reduce<string | null>((day, rate) => (!rate.bank && (day === null || rate.day > day) ? rate.day : day), null);
}

/** Official rates of the last `days` days, today included. */
export function ratesOfPeriod(rates: readonly Rate[], code: string, days: number, today: string): Rate[] {
  return officialRates(rates, code).filter(rate => rate.day <= today && calendarDaysBetween(rate.day, today) < days);
}

/** What the chart says, in a sentence with a sum. */
export function describeRates(series: readonly Rate[]): string | null {
  const first = series[0], last = series.at(-1);
  if (!first || !last || first === last) return null;
  const moved = (last.rate / first.rate - 1) * 100, days = calendarDaysBetween(first.day, last.day) + 1, name = NAMES[last.code]?.toLowerCase() ?? last.code;
  const period = `За ${days} ${plural(days, "день", "дня", "дней")}`;
  if (Math.abs(moved) < 0.05) return `${period} ${name} почти не изменился.`;
  // A round sum of about a million tenge or more: 10 000 € or 1 000 000 ₽.
  const sum = 10 ** Math.max(0, Math.ceil(Math.log10(1_000_000 / last.rate))), difference = Math.abs(last.rate - first.rate) * sum;
  const shown = difference >= 1000 ? Math.round(difference / 1000) * 1000 : Math.round(difference);
  return `${period} ${name} ${moved > 0 ? "подорожал" : "подешевел"} на ${Math.abs(moved).toLocaleString("ru-RU", { minimumFractionDigits: 1, maximumFractionDigits: 1 })}\u00a0%. `
    + `Оплата ${whole(sum)}\u00a0${currencySign(last.code)} сейчас стоит примерно на ${whole(shown)}\u00a0₸ ${moved > 0 ? "больше" : "меньше"}.`;
}

/** Marks of the axis of rates: round, three to six of them, around every value. */
export function rateScale(values: readonly number[]): { from: number; to: number; marks: number[]; digits: number } {
  const low = Math.min(...values), high = Math.max(...values);
  // Rates that never moved still need a height to draw them in.
  const spread = high - low || Math.max(high * 0.01, 0.0001);
  const power = 10 ** Math.floor(Math.log10(spread / 4)), step = [1, 2, 5, 10].map(part => part * power).find(size => spread / size <= 4) ?? power * 10;
  const start = Math.floor(round(low / step, 6)), end = Math.max(start + 1, Math.ceil(round(high / step, 6)));
  const digits = Math.max(0, -Math.floor(Math.log10(step) + 1e-9));
  const marks = Array.from({ length: end - start + 1 }, (_, index) => round((start + index) * step, digits));
  return { from: marks[0], to: marks[marks.length - 1], marks, digits };
}

/** The days offered for loading: those after the last rate when the daily load has stopped, the week before `day` when it
 *  has no rate, otherwise the month before the earliest rate, for the history. A month at most, as the bank is asked. */
export function daysToLoad(rates: readonly Rate[], code: string, day: string, today: string): { from: string; to: string; needed: boolean } {
  const latest = latestOfficialDay(rates);
  if (!latest) return { from: shiftDay(today, -30), to: today, needed: true };
  if (!rateOn(rates, code, day)) return { from: shiftDay(day, -6), to: day, needed: true };
  if (ratesStopped(latest, today)) return { from: latest < shiftDay(today, -31) ? shiftDay(today, -30) : shiftDay(latest, 1), to: today, needed: true };
  const earliest = rates.reduce((first, rate) => (!rate.bank && rate.day < first ? rate.day : first), latest);
  return { from: shiftDay(earliest, -31), to: shiftDay(earliest, -1), needed: false };
}

/** Rates come every morning once the schedule is on; three days without one means the load has stopped. */
export const ratesStopped = (latest: string | null, today: string) => !latest || calendarDaysBetween(latest, today) > 3;

export const shiftDay = (day: string, days: number) => new Date(Date.parse(`${day}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

/** By days, the latest first; a day is there when any currency has a rate on it. */
export function rateDays(rates: readonly Rate[]): RateDay[] {
  const days = new Map<string, { official: Record<string, number>; bank: Record<string, number> }>();
  for (const rate of rates) {
    const day = days.get(rate.day) ?? { official: {}, bank: {} };
    day[rate.bank ? "bank" : "official"][rate.code] = rate.rate;
    days.set(rate.day, day);
  }
  return [...days].map(([day, values]) => ({ day, ...values })).sort((a, b) => b.day.localeCompare(a.day));
}

/** A sum as it is typed: «5 200», «5200,50». null — not a positive number. */
export function typedSum(text: string): number | null {
  const plain = text.replace(/[\s\u00a0\u202f]/g, "").replace(",", ".");
  if (!/^\d{1,13}(\.\d*)?$/.test(plain)) return null;
  return Number(plain) > 0 ? Number(plain) : null;
}

/** A sum in tenge or from tenge by the rate of the date, rounded to hundredths as the database does. */
export function recalculate(rates: readonly Rate[], sum: number, code: string, toTenge: boolean, day: string): { sum: number; rate: Rate } | null {
  const rate = rateOn(rates, code, day);
  return rate && { sum: round(toTenge ? sum * rate.rate : sum / rate.rate, 2), rate };
}

const whole = (value: number) => value.toLocaleString("ru-RU", { maximumFractionDigits: 0 });
// Number("…e…"), not a multiplication: 1.005 * 100 is 100.49999999999999.
function round(value: number, digits: number): number {
  const text = value.toString();
  return text.includes("e") ? Number(value.toFixed(digits)) : Number(`${Math.round(Number(`${text}e${digits}`))}e-${digits}`);
}
