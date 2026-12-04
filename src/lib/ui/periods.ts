// The quick periods of a report (owner decision of 01.12.2026, variant B): this month, last month, this quarter and
// the year so far, as days YYYY-MM-DD of Kazakhstan. A period up to today ends today: the reports have nothing later.
export type PeriodPreset = { key: "month" | "last-month" | "quarter" | "year"; label: string; from: string; to: string };

const pad = (value: number) => String(value).padStart(2, "0");
const iso = (year: number, month: number, day: number) => `${year}-${pad(month)}-${pad(day)}`;
const lastDay = (year: number, month: number) => new Date(Date.UTC(year, month, 0)).getUTCDate();

export function periodPresets(today: string): PeriodPreset[] {
  const [year, month] = today.split("-").map(Number);
  const previous = month === 1 ? { year: year - 1, month: 12 } : { year, month: month - 1 };
  const quarterStart = month - (month - 1) % 3;
  return [
    { key: "month", label: "Этот месяц", from: iso(year, month, 1), to: today },
    { key: "last-month", label: "Прошлый месяц", from: iso(previous.year, previous.month, 1), to: iso(previous.year, previous.month, lastDay(previous.year, previous.month)) },
    { key: "quarter", label: "Квартал", from: iso(year, quarterStart, 1), to: today },
    { key: "year", label: "С начала года", from: iso(year, 1, 1), to: today },
  ];
}

/** The quick period a range is, if it is one. */
export function matchPreset(from: string, to: string, today: string) {
  return periodPresets(today).find(preset => preset.from === from && preset.to === to)?.key ?? null;
}
