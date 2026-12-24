// Short texts of the grouped lists («Прайс», «Расходы»): one way to write a day and the sign of a currency.
const SIGNS: Record<string, string> = { KZT: "₸", EUR: "€", USD: "$", RUB: "₽" };

export const currencySign = (code: string) => SIGNS[code] ?? code;

/** «2026-11-20» → «20.11.2026». */
export const dayText = (value: string) => value.slice(0, 10).split("-").reverse().join(".");

/** «2026-12-23» → «23 декабря»; with the year when it is not the year of `today`. */
export function dayLong(value: string, today: string): string {
  const day = new Date(`${value.slice(0, 10)}T00:00:00Z`).toLocaleDateString("ru-RU", { day: "numeric", month: "long", timeZone: "UTC" });
  return value.slice(0, 4) === today.slice(0, 4) ? day : `${day} ${value.slice(0, 4)}`;
}
