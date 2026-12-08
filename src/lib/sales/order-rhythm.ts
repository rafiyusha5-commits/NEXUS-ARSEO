// Customers who stopped ordering (202612071400): the database computes the usual interval and the state of every
// customer; this file reads the filters of the page, gives labels and says the row in words.
export type RhythmState = "stopped" | "late" | "draft" | "ok" | "few_orders";
export type RhythmRow = {
  customer_id: string; customer: string; state: RhythmState; order_days: number; first_order: string; last_order: string;
  days_since: number; usual_days: string | null; expected_on: string | null; times_usual: string | null;
  avg_order_kzt: string | null; month_kzt: string | null; incomplete: boolean; draft_on: string | null;
  manager_id: string | null; manager: string | null;
};
export type RhythmReport = {
  date: string;
  rules: { late: number; late_days: number; stopped: number; stopped_days: number; window: number; min_orders: number; draft_days: number };
  totals: { customers: number; stopped: number; late: number; ok: number; draft: number; few_orders: number; at_risk_month_kzt: string; at_risk_incomplete: number };
  rows: RhythmRow[];
};
export type RhythmShow = "attention" | "all";

export const stateLabels: Record<RhythmState, string> = {
  stopped: "Перестал заказывать", late: "Задерживается", draft: "Готовит заказ", ok: "В своём ритме", few_orders: "Мало заказов",
};
export const stateTone: Record<RhythmState, string> = { stopped: "status-danger", late: "warning", draft: "info", ok: "success", few_orders: "" };

/** Filters of the page: who needs attention (default) or every customer; only the customers of this employee. */
export function parseRhythmParams(params: { show?: string; mine?: string }) {
  const show: RhythmShow = params.show === "all" ? "all" : "attention";
  return { show, mine: params.mine === "1" };
}
export function filterRows(report: RhythmReport, show: RhythmShow, mine: string | null) {
  return report.rows.filter(row => (show === "all" || row.state === "stopped" || row.state === "late") && (!mine || row.manager_id === mine));
}

export function day(value: string | null | undefined) {
  return value ? value.split("-").reverse().join(".") : "—";
}
export function kzt(value: string | number | null | undefined) {
  if (value == null || value === "") return "—";
  return `${Number(value).toLocaleString("ru-RU", { maximumFractionDigits: 0 })} ₸`;
}
function days(value: number) {
  const tens = value % 100, ones = value % 10;
  const word = tens >= 11 && tens <= 14 ? "дней" : ones === 1 ? "день" : ones >= 2 && ones <= 4 ? "дня" : "дней";
  return `${value.toLocaleString("ru-RU")} ${word}`;
}
/** "в 2 раза", "в 3,3 раза", "в 11 раз". */
function times(value: number) {
  const text = value.toLocaleString("ru-RU", { maximumFractionDigits: 1 });
  if (!Number.isInteger(value)) return `${text} раза`;
  const tens = value % 100, ones = value % 10;
  return `${text} ${ones >= 2 && ones <= 4 && !(tens >= 12 && tens <= 14) ? "раза" : "раз"}`;
}
/** "раз в 14 дней" — the usual interval in words. */
export function usualText(row: RhythmRow) {
  if (row.usual_days == null) return "—";
  const value = Number(row.usual_days);
  return value === Math.round(value) ? `раз в ${days(value)}` : `раз в ${value.toLocaleString("ru-RU", { maximumFractionDigits: 1 })} дня`;
}
/** Why the customer is in the list, in words. */
export function rhythmReason(row: RhythmRow) {
  const since = `последний заказ ${day(row.last_order)}, ${days(row.days_since)} назад`;
  switch (row.state) {
    case "stopped":
    case "late":
      return `${since} — в ${times(Number(row.times_usual))} дольше обычного; ждали к ${day(row.expected_on)}`;
    case "draft": return `${since}; черновик нового заказа от ${day(row.draft_on)}`;
    case "few_orders": return `${since}; заказов: ${row.order_days} — ритм пока не известен`;
    default: return since;
  }
}
