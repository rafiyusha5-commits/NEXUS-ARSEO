// Assortment analysis (202612071300): ABC of the products sold and the stock that does not sell. The database computes;
// this file reads the parameters of the page, gives labels and builds the rows of the XLSX export.
export type AssortmentView = "abc" | "idle";
export type AbcBasis = "revenue" | "profit";
export type AbcClass = "A" | "B" | "C";

export type AbcRow = {
  product_id: string; sku: string; name: string; brand: string; class: AbcClass | null;
  pieces: string; revenue: string; revenue_share_pct: string | null; revenue_cum_pct: string | null; revenue_class: AbcClass;
  profit: string | null; margin_pct: string | null; profit_share_pct: string | null; profit_cum_pct: string | null; profit_class: AbcClass | null;
  customers: number; orders: number; lines: number; incomplete_lines: number; no_revenue_lines: number; stock_pieces: string | null;
};
export type AbcReport = {
  from: string; to: string; basis: AbcBasis; amounts: boolean; stock: boolean; borders: { a: number; b: number };
  totals: { products: number; pieces: string; revenue: string; profit: string | null; lines: number; incomplete_lines: number; no_revenue_lines: number };
  classes: Record<AbcClass, { products: number; revenue: string; profit: string | null }>;
  rows: AbcRow[];
};
export type IdleKind = "idle" | "overstock";
export type IdleRow = {
  product_id: string; sku: string; name: string; brand: string; kind: IdleKind; pieces: string | null; cost_kzt: string | null;
  incomplete: number; last_sale: string | null; stock_since: string | null; idle_days: number | null; sold_13w: string;
  cover_weeks: string | null; nearest_expiry: string | null; warehouses: number; held: boolean; in_program: boolean;
};
type IdleTotal = { products: number; pieces: string; cost_kzt: string | null; incomplete: number };
export type IdleReport = {
  date: string; weeks: number; cover_weeks: number; amounts: boolean;
  totals: { stock: Omit<IdleTotal, "incomplete">; idle: IdleTotal; overstock: IdleTotal };
  rows: IdleRow[];
};

export const viewLabels: Record<AssortmentView, string> = { abc: "ABC-анализ", idle: "Не продаётся" };
export const basisLabels: Record<AbcBasis, string> = { revenue: "По выручке", profit: "По прибыли" };
export const classHints: Record<AbcClass, string> = {
  A: "дают первые 80 % — следить за наличием",
  B: "следующие 15 %",
  C: "последние 5 % — кандидаты на вывод или распродажу",
};
export const kindLabels: Record<IdleKind, string> = { idle: "Не продаётся", overstock: "Лишний запас" };
/** Weeks without shipments the owner can choose; 8 by default (decision of 07.12.2026). */
export const IDLE_WEEKS = [4, 8, 12, 26] as const;
export const COVER_WEEKS = 26;

const DAY = /^\d{4}-\d{2}-\d{2}$/;
function shiftDays(day: string, delta: number) {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + delta);
  return date.toISOString().slice(0, 10);
}

/** View, basis, period and weeks from the query string. Default: ABC by revenue over the last 90 days, 8 weeks. */
export function parseAssortmentParams(params: { view?: string; basis?: string; from?: string; to?: string; weeks?: string }, today: string) {
  const view: AssortmentView = params.view === "idle" ? "idle" : "abc";
  const basis: AbcBasis = params.basis === "profit" ? "profit" : "revenue";
  const from = params.from && DAY.test(params.from) ? params.from : shiftDays(today, -89);
  const to = params.to && DAY.test(params.to) ? params.to : today;
  const weeks = IDLE_WEEKS.find(value => String(value) === params.weeks) ?? 8;
  return from <= to ? { view, basis, from, to, weeks } : { view, basis, from: to, to: from, weeks };
}

export function money(value: string | number | null | undefined) {
  if (value == null || value === "") return "—";
  return Number(value).toLocaleString("ru-RU", { maximumFractionDigits: 0 });
}
export function pieces(value: string | number | null | undefined) {
  if (value == null || value === "") return "—";
  return Number(value).toLocaleString("ru-RU", { maximumFractionDigits: 3 });
}
/** "1 товар", "3 товара", "5 товаров". */
export function products(count: number) {
  const tens = count % 100, ones = count % 10;
  const word = tens >= 11 && tens <= 14 ? "товаров" : ones === 1 ? "товар" : ones >= 2 && ones <= 4 ? "товара" : "товаров";
  return `${count.toLocaleString("ru-RU")} ${word}`;
}
export function percent(value: string | number | null | undefined) {
  return value == null ? "—" : `${Number(value).toLocaleString("ru-RU", { maximumFractionDigits: 1 })}\u00a0%`;
}
export function day(value: string | null | undefined) {
  return value ? value.split("-").reverse().join(".") : "—";
}
/** Share of the class in the products and in the total: "3 товара из 12 (25 %) дают 72 % выручки". */
export function classSummary(report: AbcReport, cls: AbcClass) {
  const entry = report.classes[cls];
  const total = report.basis === "profit" ? Number(report.totals.profit ?? 0) : Number(report.totals.revenue);
  const value = report.basis === "profit" ? Number(entry.profit ?? 0) : Number(entry.revenue);
  const productsShare = report.totals.products ? Math.round(entry.products / report.totals.products * 100) : 0;
  const valueShare = total > 0 ? Math.round(value / total * 100) : null;
  return { products: entry.products, productsShare, value, valueShare };
}
/** Why the row stands in the list, in words. */
export function idleReason(row: IdleRow, weeks: number) {
  if (row.kind === "idle") {
    if (!row.last_sale) return `не отгружался с прихода ${day(row.stock_since)} (${row.idle_days} дн.)`;
    // The days count from the later of the two dates: stock that came after the last shipment counts from its arrival.
    const arrived = row.stock_since && row.stock_since > row.last_sale ? `, нынешний остаток пришёл ${day(row.stock_since)}` : "";
    return `последняя отгрузка ${day(row.last_sale)}${arrived} — ${row.idle_days} дн. без продаж (порог ${weeks} нед.)`;
  }
  return `запаса на ${Number(row.cover_weeks).toLocaleString("ru-RU", { maximumFractionDigits: 0 })} нед. при продажах ${pieces(row.sold_13w)} шт. за 13 недель`;
}

/** Rows of the export: text stays text (inlineStr), missing figures are empty cells. */
export function abcRows(report: AbcReport) {
  const number = (value: string | number | null) => value == null || value === "" ? null : Number(value);
  const header = ["Класс", "Артикул", "Товар", "Бренд", "Штук", "Выручка без НДС, KZT", "Доля выручки, %", "Накопленная доля, %",
    "Класс по выручке", ...(report.amounts ? ["Валовая прибыль, KZT", "Маржа, %", "Доля прибыли, %", "Класс по прибыли"] : []),
    "Клиентов", "Заказов", "Строк без полных данных", ...(report.stock ? ["Свободный остаток, шт."] : [])];
  return [header, ...report.rows.map(row => [
    row.class ?? "", row.sku, row.name, row.brand, number(row.pieces), number(row.revenue), number(row.revenue_share_pct),
    number(row.revenue_cum_pct), row.revenue_class,
    ...(report.amounts ? [number(row.profit), number(row.margin_pct), number(row.profit_share_pct), row.profit_class ?? ""] : []),
    row.customers, row.orders, row.incomplete_lines, ...(report.stock ? [number(row.stock_pieces)] : []),
  ])];
}
export function idleRows(report: IdleReport) {
  const number = (value: string | number | null) => value == null || value === "" ? null : Number(value);
  const header = ["Вид", "Артикул", "Товар", "Бренд", "Свободный остаток, шт.", ...(report.amounts ? ["Себестоимость, KZT"] : []),
    "Последняя отгрузка", "На складе с", "Дней без продаж", "Отгружено за 13 недель, шт.", "Запас, недель", "Ближайший срок годности",
    "Складов", "Карантин или блок", "В программе"];
  return [header, ...report.rows.map(row => [
    kindLabels[row.kind], row.sku, row.name, row.brand, number(row.pieces), ...(report.amounts ? [number(row.cost_kzt)] : []),
    row.last_sale ?? "", row.stock_since ?? "", row.idle_days, number(row.sold_13w), number(row.cover_weeks), row.nearest_expiry ?? "",
    row.warehouses, row.held ? "да" : "нет", row.in_program ? "да" : "нет",
  ])];
}
