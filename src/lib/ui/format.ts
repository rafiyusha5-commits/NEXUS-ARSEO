// Short texts of the grouped lists («Прайс», «Расходы»): one way to write a day and the sign of a currency.
const SIGNS: Record<string, string> = { KZT: "₸", EUR: "€", USD: "$", RUB: "₽" };

export const currencySign = (code: string) => SIGNS[code] ?? code;

/** «2026-11-20» → «20.11.2026». */
export const dayText = (value: string) => value.slice(0, 10).split("-").reverse().join(".");
