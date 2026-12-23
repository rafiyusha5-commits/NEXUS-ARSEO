import { piecesPerUnit } from "../products/packaging.ts";

// Partial shipment (202612230100): the order keeps what leaves now, the rest becomes a linked order or is closed with a
// reason. The database checks and stores; this file suggests the quantity, reads the form and says the result in words.
export type ShortageReason = "out_of_stock" | "shelf_life" | "customer_refused" | "other";
export type ShortageChoice = "later" | ShortageReason;
export const choiceLabels: Record<ShortageChoice, string> = {
  later: "Довезти позже", out_of_stock: "Закрыть: нет на складе", shelf_life: "Закрыть: не подходит срок годности",
  customer_refused: "Закрыть: покупатель отказался", other: "Закрыть: другая причина",
};
export const reasonLabels: Record<ShortageReason, string> = {
  out_of_stock: "нет на складе", shelf_life: "не подходит срок годности", customer_refused: "покупатель отказался", other: "другая причина",
};
export const unitLabels: Record<string, string> = { piece: "шт.", box: "кор.", layer: "слой", pallet: "пал.", truck: "фура" };

type Packaging = { uom: string; units_per_parent: number | string }[];
type Balance = { product_id: string; uom: string; quantity_available: number | string; expiry_date?: string | null; batch_status?: string | null };
type Item = {
  product_id: string; uom: string; quantity: number | string;
  reservations?: { status: string; quantity: number | string; sale_quantity: number | string | null }[] | null;
};

/** How much of the line can leave: what it already holds and what is free of batches good on the shipment day, in the
 *  unit of the line, whole units. A suggestion for the form — the reservation in the database decides. */
export function canLeave(item: Item, balances: Balance[], packaging: Packaging, shipmentDate: string): number {
  const ordered = Number(item.quantity);
  const held = (item.reservations ?? []).filter(r => r.status === "active").reduce((sum, r) => sum + Number(r.sale_quantity ?? r.quantity), 0);
  if (held >= ordered) return ordered;
  const own = item.uom === "piece" ? 1 : piecesPerUnit(item.uom, packaging);
  let free = 0;
  for (const balance of balances) {
    if (balance.product_id !== item.product_id || (balance.batch_status && balance.batch_status !== "available")) continue;
    if (balance.expiry_date && balance.expiry_date < shipmentDate) continue;
    const pieces = balance.uom === item.uom ? 1 : balance.uom === "piece" ? 1 : piecesPerUnit(balance.uom, packaging);
    if (balance.uom === item.uom) free += Number(balance.quantity_available);
    else if (own && pieces) free += Number(balance.quantity_available) * pieces / own;
  }
  const total = held + free;
  return total >= ordered ? ordered : Math.max(0, Math.floor(total + 1e-9));
}

export type ShortageLine = { item_id: string; quantity: number; left: number; decision: "later" | "closed"; reason: ShortageReason | null };
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** The lines the form sent, or null when it is broken. Rules and messages for the employee are in the database. */
export function parseShortageLines(raw: string): ShortageLine[] | null {
  let rows: unknown;
  try { rows = JSON.parse(raw); } catch { return null; }
  if (!Array.isArray(rows) || !rows.length || rows.length > 500) return null;
  const lines: ShortageLine[] = [];
  for (const row of rows as Record<string, unknown>[]) {
    const choice = row?.choice;
    if (typeof row?.item_id !== "string" || !uuidPattern.test(row.item_id)) return null;
    if (typeof row.quantity !== "number" || typeof row.left !== "number" || !Number.isFinite(row.quantity) || !Number.isFinite(row.left)) return null;
    if (typeof choice !== "string" || !Object.hasOwn(choiceLabels, choice)) return null;
    lines.push({ item_id: row.item_id, quantity: row.quantity, left: row.left, decision: choice === "later" ? "later" : "closed", reason: choice === "later" ? null : choice as ShortageReason });
  }
  return lines;
}

/** The message after the order was split. */
export function splitResultText(result: { remainder_number?: string | null; unreserved?: { sku: string; message: string }[] | null } | null) {
  const rest = result?.remainder_number ? ` Остаток — заказ ${result.remainder_number}.` : "";
  const missing = result?.unreserved ?? [];
  if (!missing.length) return `В заказе осталось то, что отгружаем сейчас, товар зарезервирован.${rest}`;
  return `В заказе осталось то, что отгружаем сейчас.${rest} Не зарезервировано: ${missing.slice(0, 3).map(x => `${x.sku} — ${x.message}`).join("; ")}${missing.length > 3 ? ` и ещё ${missing.length - 3}` : ""}`;
}

export function quantityText(value: number | string, uom: string) {
  return `${Number(value).toLocaleString("ru-RU", { maximumFractionDigits: 3 })} ${unitLabels[uom] ?? uom}`;
}

// ——— «Недопоставки» ———
export type ShortageRow = {
  id: string; date: string; sale_id: string; sale_number: string; sale_status: string; customer_id: string; customer: string;
  product_id: string; sku: string; product: string; uom: string; ordered: string; left: string; short: string;
  amount: string | null; currency: string | null; decision: "later" | "closed"; reason: ShortageReason | null; note: string | null;
  delivered: string; waiting: string; remainder_id: string | null; remainder_number: string | null; remainder_status: string | null;
  remainder_date: string | null; employee: string | null;
};
export type ShortageReport = { from: string; to: string; rows: ShortageRow[] };
export type ShortageView = "list" | "customers" | "products";
export const viewLabels: Record<ShortageView, string> = { list: "Все", customers: "По покупателям", products: "По товарам" };

const DAY = /^\d{4}-\d{2}-\d{2}$/;
export function parseShortageParams(params: { view?: string; from?: string; to?: string }, today: string) {
  const view: ShortageView = params.view === "customers" || params.view === "products" ? params.view : "list";
  const start = new Date(`${today}T00:00:00Z`); start.setUTCDate(start.getUTCDate() - 89);
  const from = params.from && DAY.test(params.from) ? params.from : start.toISOString().slice(0, 10);
  const to = params.to && DAY.test(params.to) ? params.to : today;
  return from <= to ? { view, from, to } : { view, from: to, to: from };
}

/** What became of the shortage. «waiting»: something is still to be brought; «delivered»: all of it was brought later;
 *  «part»: only a part was, nothing more is expected; «refused»: the buyer did not want it; «closed»: never brought. */
export type ShortageOutcome = "waiting" | "delivered" | "part" | "refused" | "closed";
export const outcomeLabels: Record<ShortageOutcome, string> = {
  waiting: "Ждёт товара", delivered: "Довезли позже", part: "Довезли часть", refused: "Покупатель отказался", closed: "Не довезли",
};
export const outcomeTone: Record<ShortageOutcome, string> = { waiting: "warning", delivered: "success", part: "warning", refused: "", closed: "status-danger" };
export function outcome(row: ShortageRow): ShortageOutcome {
  if (row.reason === "customer_refused") return "refused";
  if (Number(row.waiting) > 0) return "waiting";
  if (Number(row.delivered) >= Number(row.short)) return "delivered";
  return Number(row.delivered) > 0 ? "part" : "closed";
}

/** Money of the rows by currency: «1 200 000 KZT + 300 EUR»; rows without a price are counted apart. */
export function amounts(rows: ShortageRow[]) {
  const sums = new Map<string, number>(); let unpriced = 0;
  for (const row of rows) {
    if (row.amount == null) unpriced += 1;
    else sums.set(row.currency ?? "", (sums.get(row.currency ?? "") ?? 0) + Number(row.amount));
  }
  const text = [...sums].sort((a, b) => b[1] - a[1]).map(([currency, sum]) => `${sum.toLocaleString("ru-RU", { maximumFractionDigits: 0 })} ${currency}`.trim()).join(" + ");
  return { text: text || "—", unpriced };
}

export type ShortageGroup = { id: string; name: string; rows: ShortageRow[]; orders: number; quantity: string; money: string; counts: Record<ShortageOutcome, number> };
/** The rows of one buyer or one product together; what the buyer refused is shown but is not our shortage. */
export function groupShortages(rows: ShortageRow[], by: "customers" | "products"): ShortageGroup[] {
  const groups = new Map<string, ShortageRow[]>();
  for (const row of rows) {
    const key = by === "customers" ? row.customer_id : row.product_id;
    groups.set(key, [...(groups.get(key) ?? []), row]);
  }
  return [...groups].map(([id, own]) => {
    const ours = own.filter(row => outcome(row) !== "refused");
    const counts: Record<ShortageOutcome, number> = { waiting: 0, delivered: 0, part: 0, refused: 0, closed: 0 };
    for (const row of own) counts[outcome(row)] += 1;
    const units = new Map<string, number>();
    for (const row of ours) units.set(row.uom, (units.get(row.uom) ?? 0) + Number(row.short));
    return {
      id, name: by === "customers" ? own[0].customer : `${own[0].sku} · ${own[0].product}`, rows: own, orders: new Set(ours.map(row => row.sale_id)).size,
      quantity: [...units].map(([uom, sum]) => quantityText(sum, uom)).join(" + ") || "—", money: amounts(ours).text, counts,
    };
  }).sort((a, b) => (b.rows.length - b.counts.refused) - (a.rows.length - a.counts.refused) || a.name.localeCompare(b.name, "ru"));
}
