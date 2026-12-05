// Trade spend of customers (202612051000, docs/trade-spend.md): the database computes and checks; this file only names
// things and reads the parameters of the page.

export type TradeTab = "profit" | "accruals" | "terms" | "payments";
export type TermKind = "retro_bonus" | "data_fee";
export type PaymentKind = TermKind | "marketing_payment" | "promo_bonus";

export const TABS: Array<[TradeTab, string]> = [
  ["profit", "Прибыль клиентов"], ["accruals", "Начисления"], ["terms", "Условия клиентов"], ["payments", "Выплаты сетям"],
];

export const KIND_LABELS: Record<PaymentKind, string> = {
  retro_bonus: "Ретро-бонус", data_fee: "Плата за данные о продажах", marketing_payment: "Маркетинговая выплата", promo_bonus: "Акционный бонус",
};
export const PERIOD_LABELS: Record<string, string> = { month: "ежемесячно", quarter: "ежеквартально" };
export const TERM_STATUS: Record<string, string> = { draft: "Черновик", approved: "Утверждено", cancelled: "Отменено" };
export const PAYMENT_STATUS: Record<string, string> = { draft: "Черновик", approved: "Утверждена", paid: "Оплачена", cancelled: "Отменена" };

export type AccrualRow = {
  term_id: string; customer_id: string; customer: string | null; kind: TermKind; percent: string; period: "month" | "quarter";
  period_start: string; period_end: string; from: string; to: string; finished: boolean;
  base_gross: string; base_net: string; incomplete_lines: number; accrual_gross: string; accrual_net: string;
  invoiced: string; paid: string; drafts: string; no_rate: number; difference: string;
};
export type AccrualReport = { from: string; to: string; currency: string; rows: AccrualRow[] };

export type TradeProfitRow = {
  customer_id: string; name: string; revenue_net: string; revenue_gross: string; complete_revenue: string; cost: string; profit: string;
  retro_bonus: string; data_fee: string; marketing_payment: string; promo_bonus: string; trade_spend: string; profit_after: string;
  margin_pct: string | number | null; margin_after_pct: string | number | null; trade_share_pct: string | number | null;
  lines: number; incomplete_lines: number; payments_without_rate: number;
};
export type TradeProfitReport = {
  from: string; to: string; currency: string; rows: TradeProfitRow[];
  totals: Omit<TradeProfitRow, "customer_id" | "name" | "margin_pct" | "margin_after_pct" | "trade_share_pct">;
};

const DAY = /^\d{4}-\d{2}-\d{2}$/;
/** Tab and period from the query string; default: profit for the current month in Kazakhstan. */
export function parseTradeParams(params: { tab?: string; from?: string; to?: string }, today: string) {
  const tab: TradeTab = TABS.some(([key]) => key === params.tab) ? params.tab as TradeTab : "profit";
  const from = params.from && DAY.test(params.from) ? params.from : `${today.slice(0, 7)}-01`;
  const to = params.to && DAY.test(params.to) ? params.to : today;
  return from <= to ? { tab, from, to } : { tab, from: to, to: from };
}

/** «Октябрь 2026» for a month, «IV квартал 2026» for a quarter. */
export function periodName(period: "month" | "quarter", start: string) {
  const [year, month] = start.split("-").map(Number);
  if (period === "quarter") return `${["I", "II", "III", "IV"][Math.floor((month - 1) / 3)]} квартал ${year}`;
  const name = new Intl.DateTimeFormat("ru-RU", { month: "long", timeZone: "UTC" }).format(new Date(Date.UTC(year, month - 1, 1)));
  return `${name[0].toLocaleUpperCase("ru-RU")}${name.slice(1)} ${year}`;
}

/** The difference between what the chain invoiced and what the conditions accrue, in words. */
export function differenceText(row: Pick<AccrualRow, "invoiced" | "accrual_gross" | "difference" | "finished">) {
  if (Number(row.invoiced) === 0) return row.finished ? "сеть ещё не выставила" : "период не закончен";
  const difference = Number(row.difference);
  if (Math.abs(difference) < 0.005) return "совпадает";
  return difference > 0 ? "сеть выставила больше" : "сеть выставила меньше";
}
