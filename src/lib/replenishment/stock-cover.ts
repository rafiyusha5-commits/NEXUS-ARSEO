// «Хватит ли товара» (202612110100): the database returns the stock, the deliveries on the way, the open orders and the
// sales of the window for every product and warehouse; this file projects when the product runs out, by the principle
// of the «Автозаказ Казахстан» (src/lib/replenishment/calculate.ts): the demand of the first k days is the larger of
// the average sales × k and the orders due by then; the stock grows by the deliveries on their dates. Planning only —
// nothing is reserved, ordered or stored.
import { matchesProductSearch } from "../products/search.ts";

export type Dated = { date: string; quantity: number | string };
export type CoverData = {
  warehouse_id: string; on_hand: string; reserved: string; unusable: string; nearest_expiry: string | null;
  inbound: Dated[]; inbound_overdue: string; inbound_undated: string; unconfirmed: string;
  orders: Dated[]; sold: string; sale_days: number; uom_unknown: boolean;
};
export type ProductInfo = {
  product_id: string; sku: string; name: string; brand: string | null; status: string; shelf_life_days: number | null;
  box_pieces: string | null; supplier_id: string | null; supplier: string | null; articles: string[]; barcodes: string[];
};
export type CoverWindow = {
  as_of: string; weeks: number; from: string; to: string; days: number; confirmed: boolean; shortened: boolean;
  complete_from: string | null; reason: string | null; set_by: string | null; set_at: string | null; can_set_history: boolean;
};
export type Warehouse = { id: string; code: string; name: string };
export type CoverReport = CoverWindow & { warehouses: Warehouse[]; suppliers: { id: string; name: string }[]; rows: (ProductInfo & CoverData)[] };
export type ProductCover = CoverWindow & {
  product: ProductInfo; warehouses: Warehouse[]; rows: CoverData[];
  batches: { warehouse_id: string; batch: string; status: string; expired: boolean; expiry: string; manufactured: string | null; on_hand: string | null; reserved: string | null; shelf_pct: string | null }[];
  inbound: { shipment_id: string; shipment_number: string; vehicle: number | null; warehouse_id: string; shipment_status: string; vehicle_status: string | null; quantity: string | null; ordered: string | null; arrival: string | null; arrived: boolean | null }[];
  orders: { sale_id: string; sale_number: string; status: string; warehouse_id: string; customer: string | null; planned: string; quantity: string | null; reserved: string }[];
  weekly_from: string; weekly: { week: string; warehouse_id: string; quantity: string }[];
};

/** out — nothing to sell already; gap — runs out within the horizon and a delivery comes only later; soon — runs out
 *  within the horizon, nothing on the way after it; ok — lasts longer; idle — no sales and no orders; unknown — the
 *  history is empty and there are no orders; conversion — a unit without its pieces, the numbers are incomplete. */
export type CoverState = "out" | "gap" | "soon" | "ok" | "idle" | "unknown" | "conversion";
export type Projection = {
  state: CoverState; daily: number | null; onHand: number; coverDays: number | null; runsOutOn: string | null;
  nextArrival: string | null; inbound: number; orders: number;
};

export const HORIZON_DAYS = 365;
export const WEEK_OPTIONS = [4, 8, 13, 26] as const;
export const stateLabels: Record<CoverState, string> = {
  out: "Нет в наличии", gap: "Закончится до прихода", soon: "Скоро закончится", ok: "Хватает", idle: "Нет продаж",
  unknown: "Продажи неизвестны", conversion: "Нет пересчёта упаковки",
};
export const stateTone: Record<CoverState, string> = {
  out: "status-danger", gap: "status-danger", soon: "warning", ok: "success", idle: "", unknown: "", conversion: "warning",
};
const order: CoverState[] = ["out", "gap", "soon", "conversion", "ok", "unknown", "idle"];
export const attentionStates: CoverState[] = ["out", "gap", "soon", "conversion"];

const DAY = 86_400_000;
function dayNumber(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new Error("Некорректная дата");
  return Date.parse(`${value}T00:00:00Z`) / DAY;
}
function dateOf(n: number) { return new Date(n * DAY).toISOString().slice(0, 10); }
const num = (value: number | string | null | undefined) => { const n = Number(value ?? 0); return Number.isFinite(n) ? n : 0; };

/** When the product runs out at one warehouse. horizonDays — what counts as «soon». */
export function project(row: CoverData, window: Pick<CoverWindow, "as_of" | "days">, horizonDays: number): Projection {
  const start = dayNumber(window.as_of);
  const onHand = num(row.on_hand);
  const daily = window.days > 0 ? num(row.sold) / window.days : null;
  const inbound = row.inbound.map(x => ({ day: dayNumber(x.date), quantity: num(x.quantity) })).sort((a, b) => a.day - b.day);
  const orders = row.orders.map(x => ({ day: dayNumber(x.date), quantity: num(x.quantity) })).sort((a, b) => a.day - b.day);
  const inboundTotal = inbound.reduce((s, x) => s + x.quantity, 0), ordersTotal = orders.reduce((s, x) => s + x.quantity, 0);
  const base = { daily, onHand, inbound: inboundTotal, orders: ordersTotal, coverDays: null, runsOutOn: null, nextArrival: null };
  if (row.uom_unknown) return { ...base, state: "conversion" };
  if (!(daily && daily > 0) && ordersTotal <= 0) return { ...base, state: daily === null ? "unknown" : "idle" };
  let available = onHand, due = 0, i = 0, j = 0;
  for (let k = 1; k <= HORIZON_DAYS; k++) {
    const today = start + k - 1;
    while (i < inbound.length && inbound[i].day <= today) available += inbound[i++].quantity;
    while (j < orders.length && orders[j].day <= today) due += orders[j++].quantity;
    const need = Math.max((daily ?? 0) * k, due);
    if (need > available + 1e-9) {
      const nextArrival = inbound.find(x => x.day > today);
      const coverDays = k - 1;
      const state: CoverState = coverDays >= horizonDays ? "ok" : coverDays === 0 && onHand <= 0 ? "out" : nextArrival ? "gap" : "soon";
      return { ...base, state, coverDays, runsOutOn: dateOf(today), nextArrival: nextArrival ? dateOf(nextArrival.day) : null };
    }
  }
  return { ...base, state: "ok" };
}

export type CoverLine = ProductInfo & CoverData & { projection: Projection };
export type CoverFilters = { q: string; supplier: string; warehouse: string; show: "attention" | "all"; weeks: number; horizon: number };

export function parseCoverParams(params: { q?: string; supplier?: string; warehouse?: string; show?: string; weeks?: string; horizon?: string }): CoverFilters {
  const pick = (value: string | undefined, fallback: number) => WEEK_OPTIONS.includes(Number(value) as (typeof WEEK_OPTIONS)[number]) ? Number(value) : fallback;
  return {
    q: (params.q ?? "").trim().slice(0, 100), supplier: params.supplier ?? "", warehouse: params.warehouse ?? "",
    show: params.show === "all" ? "all" : "attention", weeks: pick(params.weeks, 8), horizon: pick(params.horizon, 8),
  };
}

/** Rows of the list: filtered by the article (or name, barcode), supplier and warehouse; with an article given, every
 *  state is shown — the employee is looking for that product. The most urgent first. */
export function coverLines(report: CoverReport, filters: CoverFilters, horizonDays = filters.horizon * 7): CoverLine[] {
  const lines = report.rows
    .filter(row => (!filters.supplier || row.supplier_id === filters.supplier) && (!filters.warehouse || row.warehouse_id === filters.warehouse))
    .filter(row => !filters.q || matchesProductSearch({
      internal_sku: row.sku, name: { ru: row.name }, brand: row.brand, category: "", hs_code: null, manufacturer: row.supplier,
      identifiers: [...row.articles.map(value => ({ identifier_type: "supplier_sku", value })), ...row.barcodes.map(value => ({ identifier_type: "gtin", value }))],
      packaging: [],
    }, filters.q, "all"))
    .map(row => ({ ...row, projection: project(row, report, horizonDays) }));
  return lines
    .filter(line => filters.q || filters.show === "all" || attentionStates.includes(line.projection.state))
    .sort((a, b) => order.indexOf(a.projection.state) - order.indexOf(b.projection.state)
      || (a.projection.runsOutOn ?? "9999").localeCompare(b.projection.runsOutOn ?? "9999")
      || a.sku.localeCompare(b.sku, "ru") || a.warehouse_id.localeCompare(b.warehouse_id));
}

export function countStates(lines: CoverLine[]) {
  const counts = Object.fromEntries(order.map(state => [state, 0])) as Record<CoverState, number>;
  for (const line of lines) counts[line.projection.state]++;
  return counts;
}

export function day(value: string | null | undefined) { return value ? value.split("-").reverse().join(".") : "—"; }
export function pieces(value: number | string | null | undefined) {
  if (value == null || value === "") return "—";
  return `${Number(value).toLocaleString("ru-RU", { maximumFractionDigits: 1 })} шт.`;
}
export function perDay(value: number | null) {
  if (value === null) return "—";
  if (value > 0 && value < 0.1) return "меньше 0,1 в день";
  return `${value.toLocaleString("ru-RU", { maximumFractionDigits: 1 })} в день`;
}
export function daysText(value: number) {
  const tens = value % 100, ones = value % 10;
  const word = tens >= 11 && tens <= 14 ? "дней" : ones === 1 ? "день" : ones >= 2 && ones <= 4 ? "дня" : "дней";
  return `${value.toLocaleString("ru-RU")} ${word}`;
}
/** «хватит на 12 дней, до 23.12», «закончится сегодня», «больше года». */
export function coverText(p: Projection) {
  if (p.state === "conversion") return "в единицах без пересчёта в штуки";
  if (p.state === "idle") return "продаж и заказов нет";
  if (p.state === "unknown") return "продажи за период неизвестны";
  if (p.runsOutOn === null || p.coverDays === null) return "больше года";
  const gap = p.nextArrival ? `; следующий приход ${day(p.nextArrival)}` : "";
  if (p.coverDays === 0) return p.onHand <= 0 ? `нет сейчас${p.nextArrival ? `; приход ${day(p.nextArrival)}` : ""}` : `меньше чем на день${gap}`;
  return `на ${daysText(p.coverDays)}, закончится ${day(p.runsOutOn)}${gap}`;
}
export const batchStatuses: Record<string, string> = { available: "Доступна", quarantine: "Карантин", blocked: "Заблокирована", depleted: "Израсходована" };
export const saleStatuses: Record<string, string> = { draft: "Остаток заказа, ждёт товара", reserved: "Зарезервирован", confirmed: "Подтверждён" };
/** What to know about a line on the way: why it does not count, or that the truck is already here. */
export function inboundMark(x: ProductCover["inbound"][number], asOf: string) {
  return x.quantity == null ? "заказано, поставщик не подтвердил — не считается"
    : x.arrived ? "машина прибыла, ещё не принята" : !x.arrival ? "нет даты прибытия — не считается"
    : x.arrival < asOf ? "дата прошла — не считается, уточните" : "";
}
export function windowText(w: CoverWindow) {
  if (w.days <= 0) return "Продаж за период нет: история в Nexus начинается сегодня";
  const base = `Средние продажи — за ${daysText(w.days)}: ${day(w.from)}–${day(w.to)}`;
  return w.shortened ? `${base} (с даты полной истории ${day(w.complete_from)})` : base;
}
export function coverHref(filters: CoverFilters, next: Partial<CoverFilters>) {
  const v = { ...filters, ...next };
  const q = new URLSearchParams();
  if (v.q) q.set("q", v.q);
  if (v.supplier) q.set("supplier", v.supplier);
  if (v.warehouse) q.set("warehouse", v.warehouse);
  if (v.show === "all") q.set("show", "all");
  if (v.weeks !== 8) q.set("weeks", String(v.weeks));
  if (v.horizon !== 8) q.set("horizon", String(v.horizon));
  const text = q.toString();
  return `/replenishment/stock${text ? `?${text}` : ""}`;
}
