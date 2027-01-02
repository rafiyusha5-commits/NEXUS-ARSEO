// «Заказ поставщику» (202612110200): how much to order from one supplier, by the principle of the «Автозаказ
// Казахстан» (src/lib/replenishment/calculate.ts). Everything arrives in Aktobe (the main hub) and is taken from there to
// the warehouses (owner, 11.12.2026), so the needs of all warehouses make one order:
//   * the horizon of a warehouse: from the order to the arrival in Aktobe (production + transit), plus the way from
//     Aktobe for the other warehouses, plus the days the order covers;
//   * the need: the larger of the average sales × horizon and the open orders due by then, plus the safety stock
//     serviceZ × the deviation of the daily sales × √horizon;
//   * what is there: the usable stock minus what spoils before it sells (FEFO at the average sales; a batch stops selling
//     on its expiry, or earlier when its remaining shelf life falls below minShelfPct), plus the deliveries arriving by
//     the end of the horizon (late ones, without a date or not confirmed by the supplier do not count);
//   * the order: what is missing over all warehouses, rounded up to the product's box or pallet.
// Planning only: nothing is ordered, reserved or stored here.
import type { CoverData, CoverWindow, Warehouse } from "./stock-cover.ts";

export type OrderUnit = "box" | "pallet";
export type OrderSettings = {
  productionDays: number; transitDays: number; distributionDays: number; coverDays: number;
  serviceZ: number; minShelfPct: number; defaultUnit: OrderUnit; units: Record<string, OrderUnit>;
};
/** Suggestions for a supplier without settings — the same as the Автозаказ; they must be checked and saved. */
export const DEFAULT_ORDER_SETTINGS: OrderSettings = {
  productionDays: 14, transitDays: 30, distributionDays: 3, coverDays: 30, serviceZ: 1.65, minShelfPct: 0, defaultUnit: "box", units: {},
};
export type OrderProduct = {
  product_id: string; sku: string; name: string; brand: string | null; shelf_life_days: number | null;
  box_pieces: string | null; pallet_pieces: string | null; truck_pieces: string | null;
};
export type OrderRow = CoverData & { product_id: string; sold_sq: string };
export type OrderBatch = { product_id: string; warehouse_id: string; quantity: string; expiry: string; manufactured: string | null };
export type SupplierOrderReport = CoverWindow & {
  can_edit: boolean; supplier: { id: string; name: string | null }; hub: Warehouse | null; warehouses: Warehouse[];
  settings: OrderSettings | null; settings_reason: string | null; settings_by: string | null; settings_at: string | null;
  products: OrderProduct[]; rows: OrderRow[]; batches: OrderBatch[];
};
export type SupplierList = CoverWindow & { suppliers: { id: string; name: string; products: number }[] };

export type WarehouseNeed = {
  warehouseId: string; horizon: number; daily: number | null; sigma: number; demand: number; safety: number; need: number;
  stock: number; reserved: number; spoiled: number; inbound: number; available: number; shortage: number;
};
export type OrderLine = {
  product: OrderProduct; unit: OrderUnit; unitPieces: number | null; palletPieces: number | null; truckPieces: number | null;
  warehouses: WarehouseNeed[]; daily: number | null; need: number; safety: number; stock: number; reserved: number; spoiled: number; inbound: number;
  available: number; shortage: number; recommendedUnits: number | null; blockers: string[]; notes: string[];
};

const DAY = 86_400_000;
function dayNumber(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new Error("Некорректная дата");
  return Date.parse(`${value}T00:00:00Z`) / DAY;
}
const num = (value: number | string | null | undefined) => { const n = Number(value ?? 0); return Number.isFinite(n) ? n : 0; };
const positive = (value: string | null | undefined) => { const n = Number(value); return value != null && Number.isFinite(n) && n > 0 ? n : null; };
const round = (n: number) => Math.round((n + Number.EPSILON) * 1000) / 1000;

/** The settings saved for the supplier, or the suggestions; the days of the order may be chosen for one calculation. */
export function effectiveSettings(report: Pick<SupplierOrderReport, "settings">, coverDays?: number | null): OrderSettings {
  const saved = report.settings ?? DEFAULT_ORDER_SETTINGS;
  const cover = coverDays && Number.isInteger(coverDays) && coverDays >= 1 && coverDays <= 365 ? coverDays : saved.coverDays;
  return { ...DEFAULT_ORDER_SETTINGS, ...saved, units: { ...(saved.units ?? {}) }, coverDays: cover };
}

/** Pieces of the usable stock that do not sell before the batch stops selling, at `daily` pieces a day, FEFO. */
export function spoilage(batches: { quantity: number; expiry: string; manufactured: string | null }[], shelfDays: number | null,
  minShelfPct: number, start: number, horizon: number, daily: number): number {
  const lots = batches.map(b => {
    const expiry = dayNumber(b.expiry);
    const full = b.manufactured ? expiry - dayNumber(b.manufactured) : shelfDays;
    // The last day the batch still sells: its remaining shelf life is at least minShelfPct of the full one.
    const until = minShelfPct > 0 && full && full > 0 ? expiry - Math.ceil(full * minShelfPct / 100 - 1e-9) : expiry;
    return { until, left: b.quantity };
  }).sort((a, b) => a.until - b.until);
  let spoiled = 0;
  for (let k = 0; k < horizon; k++) {
    const today = start + k;
    for (const lot of lots) if (lot.left > 0 && lot.until < today) { spoiled += lot.left; lot.left = 0; }
    let sell = daily;
    for (const lot of lots) {
      if (sell <= 0) break;
      if (lot.left <= 0 || lot.until < today) continue;
      const take = Math.min(lot.left, sell); lot.left -= take; sell -= take;
    }
  }
  return round(spoiled);
}

export function orderLines(report: SupplierOrderReport, settings: OrderSettings): OrderLine[] {
  const start = dayNumber(report.as_of);
  const lead = settings.productionDays + settings.transitDays;
  const hub = report.hub?.id ?? null;
  return report.products.map(product => {
    const unit: OrderUnit = settings.units[product.product_id] ?? settings.defaultUnit;
    const unitPieces = positive(unit === "pallet" ? product.pallet_pieces : product.box_pieces);
    const rows = report.rows.filter(r => r.product_id === product.product_id);
    const blockers: string[] = [], notes: string[] = [];
    const warehouses: WarehouseNeed[] = report.warehouses.map(w => {
      const row = rows.find(r => r.warehouse_id === w.id);
      const horizon = lead + settings.coverDays + (w.id === hub ? 0 : settings.distributionDays);
      const end = start + horizon - 1;
      const daily = report.days > 0 ? num(row?.sold) / report.days : null;
      const sigma = report.days > 0 && daily !== null ? Math.sqrt(Math.max(0, num(row?.sold_sq) / report.days - daily * daily)) : 0;
      const ordersDue = (row?.orders ?? []).filter(o => dayNumber(o.date) <= end).reduce((s, o) => s + num(o.quantity), 0);
      const demand = Math.max((daily ?? 0) * horizon, ordersDue);
      const safety = settings.serviceZ * sigma * Math.sqrt(horizon);
      const stock = num(row?.on_hand);
      const lots = report.batches.filter(b => b.product_id === product.product_id && b.warehouse_id === w.id)
        .map(b => ({ quantity: num(b.quantity), expiry: b.expiry, manufactured: b.manufactured }));
      const spoiled = Math.min(stock, spoilage(lots, product.shelf_life_days, settings.minShelfPct, start, horizon, daily ?? 0));
      const inbound = (row?.inbound ?? []).filter(x => dayNumber(x.date) <= end).reduce((s, x) => s + num(x.quantity), 0);
      const available = stock - spoiled + inbound;
      const need = demand + safety;
      return { warehouseId: w.id, horizon, daily, sigma: round(sigma), demand: round(demand), safety: round(safety), need: round(need),
        stock, reserved: num(row?.reserved), spoiled, inbound, available: round(available), shortage: round(Math.max(0, need - available)) };
    });
    const sum = (key: keyof WarehouseNeed) => round(warehouses.reduce((s, x) => s + (x[key] as number), 0));
    const need = sum("need"), available = sum("available");
    const shortage = round(Math.max(0, need - available));
    if (!report.settings) blockers.push("Сохраните настройки поставщика: сроки по умолчанию — только предложение");
    if (!report.confirmed) blockers.push("Укажите дату, с которой все продажи в Nexus");
    if (report.days <= 0) blockers.push("Продаж за период нет: история в Nexus начинается сегодня");
    if (rows.some(r => r.uom_unknown)) blockers.push("Есть единицы без пересчёта в штуки");
    if (!unitPieces) blockers.push(`Не задано, сколько штук ${unit === "pallet" ? "на паллете" : "в коробе"}`);
    const late = rows.reduce((s, r) => s + num(r.inbound_overdue) + num(r.inbound_undated), 0);
    const unconfirmed = rows.reduce((s, r) => s + num(r.unconfirmed), 0);
    const spoiled = sum("spoiled");
    if (late > 0) notes.push(`в пути без надёжной даты ${late.toLocaleString("ru-RU")} шт. — не считается, уточните дату`);
    if (unconfirmed > 0) notes.push(`заказано, но не подтверждено поставщиком ${unconfirmed.toLocaleString("ru-RU")} шт. — не считается`);
    if (spoiled > 0) notes.push(`не успеет продаться до конца срока ${spoiled.toLocaleString("ru-RU", { maximumFractionDigits: 1 })} шт.`);
    if (settings.minShelfPct > 0 && !product.shelf_life_days && report.batches.some(b => b.product_id === product.product_id && !b.manufactured))
      notes.push("у товара не указан срок годности: ОСГ партий без даты производства не проверяется");
    const recommendedUnits = blockers.length ? null : shortage <= 0 ? 0 : Math.ceil(shortage / unitPieces! - 1e-9);
    const dailyTotal = report.days > 0 ? round(warehouses.reduce((s, x) => s + (x.daily ?? 0), 0)) : null;
    return { product, unit, unitPieces, palletPieces: positive(product.pallet_pieces), truckPieces: positive(product.truck_pieces), warehouses,
      daily: dailyTotal, need, safety: sum("safety"), stock: sum("stock"), reserved: sum("reserved"), spoiled, inbound: sum("inbound"), available, shortage,
      recommendedUnits, blockers, notes };
  });
}

/** The order of the list: first what can be calculated, the largest shortage first. */
export function byShortage(a: OrderLine, b: OrderLine) {
  return Number(b.blockers.length === 0) - Number(a.blockers.length === 0) || b.shortage - a.shortage || a.product.sku.localeCompare(b.product.sku, "ru");
}

/** Pieces, pallets and trucks of an order: quantities are in the line's units (boxes or pallets). */
export function orderTotals(lines: OrderLine[], quantities: Record<string, number>) {
  let pieces = 0, pallets = 0, trucks = 0, withoutPallet = 0, withoutTruck = 0, products = 0;
  for (const line of lines) {
    const units = quantities[line.product.product_id] ?? 0;
    if (!(units > 0) || !line.unitPieces) continue;
    const p = units * line.unitPieces;
    products++; pieces += p;
    if (line.palletPieces) pallets += p / line.palletPieces; else withoutPallet++;
    if (line.truckPieces) trucks += p / line.truckPieces; else withoutTruck++;
  }
  return { products, pieces: round(pieces), pallets: round(pallets), trucks: round(trucks), withoutPallet, withoutTruck };
}

/** «1 полная машина и вторая на 40 %», «машина на 75 %». */
export function trucksText(trucks: number) {
  if (trucks <= 0) return "—";
  const full = Math.floor(trucks + 1e-9), rest = Math.round((trucks - full) * 100);
  const word = (n: number) => { const t = n % 100, o = n % 10; return t >= 11 && t <= 14 ? "полных машин" : o === 1 ? "полная машина" : o >= 2 && o <= 4 ? "полные машины" : "полных машин"; };
  if (full === 0) return rest === 0 ? "меньше 1 % машины" : `машина на ${rest} %`;
  if (rest === 0) return `${full} ${word(full)}`;
  return `${full} ${word(full)} и ещё одна на ${rest} %`;
}
export function unitLabel(unit: OrderUnit, n: number) {
  const t = n % 100, o = n % 10;
  if (unit === "pallet") return t >= 11 && t <= 14 ? "паллет" : o === 1 ? "паллета" : o >= 2 && o <= 4 ? "паллеты" : "паллет";
  return t >= 11 && t <= 14 ? "коробов" : o === 1 ? "короб" : o >= 2 && o <= 4 ? "короба" : "коробов";
}
export function parseOrderParams(params: { supplier?: string; weeks?: string; cover?: string }) {
  const supplier = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(params.supplier ?? "") ? params.supplier!.toLowerCase() : "";
  const weeks = [4, 8, 13, 26].includes(Number(params.weeks)) ? Number(params.weeks) : 8;
  const cover = Number(params.cover);
  return { supplier, weeks, cover: Number.isInteger(cover) && cover >= 1 && cover <= 365 ? cover : null };
}

/** The longest horizon of the calculation: the period a plan made from this order covers from today. */
export function planHorizonDays(settings: OrderSettings) {
  return settings.productionDays + settings.transitDays + settings.distributionDays + settings.coverDays;
}
export type PlanLine = {
  productId: string; unit: OrderUnit; units: number; recommendedUnits: number;
  need: number; stock: number; reserved: number; inbound: number; safety: number; spoiled: number;
};
/** What «В план закупок» sends (202612110300): the lines ordered (more than zero) with what the order showed. */
export function planLines(lines: OrderLine[], quantities: Record<string, number>): PlanLine[] {
  return lines
    .filter(line => !line.blockers.length && line.unitPieces && (quantities[line.product.product_id] ?? 0) > 0)
    .map(line => ({
      productId: line.product.product_id, unit: line.unit, units: Math.floor(quantities[line.product.product_id]),
      recommendedUnits: line.recommendedUnits ?? 0, need: line.need, stock: line.stock, reserved: Math.min(line.reserved, line.stock),
      inbound: line.inbound, safety: line.safety, spoiled: line.spoiled,
    }));
}
