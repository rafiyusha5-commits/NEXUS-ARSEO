// Trade spend of customers (202612051000, docs/trade-spend.md): the database computes and checks; this file only names
// things and reads the parameters of the page.

export type TradeTab = "profit" | "promo" | "accruals" | "terms" | "payments";
export type TermKind = "retro_bonus" | "data_fee";
export type PaymentKind = TermKind | "marketing_payment" | "promo_bonus";

export const TABS: Array<[TradeTab, string]> = [
  ["profit", "Прибыль по клиентам"], ["promo", "Итоги промо"], ["accruals", "Начисления"], ["terms", "Условия клиентов"], ["payments", "Выплаты сетям"],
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

// Results of promotions and the chains' sales reports (202612051100, docs/promo-results.md).
export type PromoProduct = {
  product_id: string; product: string; discount_pct: string | null; planned_uplift: string; base_pieces: string; usual_pieces: string;
  promo_pieces: string; extra_pieces: string; revenue_net: string; profit: string | null; profit_per_piece: string | null; extra_profit: string | null;
};
export type PromoResult = {
  program_id: string; name: string; version: number; customer_id: string | null; customer: string | null; starts_on: string; ends_on: string;
  finished: boolean; planned_uplift: string; usual_pieces: string; promo_pieces: string; extra_pieces: string; revenue_net: string;
  promo_bonus: string; marketing_payment: string; costs: string; payments_without_rate: number; claim_drafts: number; claims_approved: number;
  profit: string | null; extra_profit: string | null; result: string | null; roi_pct: string | number | null; incomplete: boolean;
  products: PromoProduct[];
};
export type PromoResults = { from: string; to: string; currency: string; profit_visible: boolean; rows: PromoResult[] };
export type ClaimLine = {
  id: string; product_id: string; product: string; quantity_pieces: string; claimed_amount: string; discount_pct: string | null;
  price_per_piece: string | null; expected_amount: string | null; difference: string | null; shipped_pieces: string; flags: string[];
};
export type PromoClaim = {
  id: string; customer_id: string; customer: string | null; document_number: string | null; document_date: string | null; note: string | null;
  status: "draft" | "approved" | "cancelled"; cancellation_reason: string | null; payment_status: string | null; claimed: string; lines: ClaimLine[];
};

/** The last reading of a chain's file into a claim (promo_claim_imports, 202612061000). */
export type PromoClaimImport = {
  id: string; claim_id: string; file_name: string; sheet_name: string | null; rows_read: number; lines_saved: number;
  claimed_total: string | number; file_total: string | number | null; created_at: string;
  problems: Array<{ row: string | null; barcode?: string | null; name: string | null; quantity?: string | null; amount?: string | null; reason: string }>;
};
/** A chain's act of completed works read for checking (trade_acts_open, 202612061100). */
export type TradeActLine = {
  id: string; line_no: number; description: string; amount: string; vat_amount: string; kind: PaymentKind;
  period_start: string; period_end: string; chain_name: string | null; decision: "payment" | "skipped" | null;
  trade_payment_id: string | null; payment_status: string | null; customer_id: string | null; chain_found: boolean;
  promotions: Array<{ id: string; name: string; version: number; starts_on: string; ends_on: string }>;
};
export type TradeAct = {
  id: string; file_name: string; executor_bin: string; executor_name: string; executor_id: string | null; executor: string | null;
  act_number: string; act_date: string; contract: string | null; total: string | null; vat_total: string | null;
  status: "new" | "posted" | "dismissed"; dismissal_reason: string | null; created_at: string; lines_total: string | null;
  similar_payments: number; lines: TradeActLine[];
};
export const ACT_STATUS: Record<string, string> = { new: "На разборе", posted: "Разобран", dismissed: "Отложен" };

export const CLAIM_STATUS: Record<string, string> = { draft: "Черновик", approved: "Утверждена", cancelled: "Отменена" };
export const CLAIM_FLAGS: Record<string, string> = {
  claimed_more: "сеть просит больше, чем даёт скидка",
  more_than_shipped: "продано больше, чем мы отгрузили сети за акцию и 8 недель до неё",
  no_price: "нет наших отгрузок этого товара сети — цену не с чем сравнить",
};

/** Whether a promotion paid off, in words; null while its costs or profit are unknown. */
export function promoVerdict(row: Pick<PromoResult, "result" | "costs" | "finished">) {
  if (row.result == null) return null;
  if (Number(row.costs) === 0) return row.finished ? "затрат по акции нет" : "акция идёт, затрат пока нет";
  const result = Number(row.result);
  if (!row.finished) return result >= 0 ? "пока окупается" : "пока не окупается";
  return result >= 0 ? "окупилась" : "не окупилась";
}
