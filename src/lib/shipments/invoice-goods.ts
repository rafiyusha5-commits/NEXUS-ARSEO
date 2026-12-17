import { normalizeProductName } from "../document-extraction/esf.ts";
import { documentUnit } from "./document-quantities.ts";

// The goods of a shipment come from the supplier's invoice (owner decision 16.12.2026): the read invoice lines are
// matched with the catalog and compared with the shipment's lines; the invoice replaces them and the difference is
// shown. Nothing is written here: an employee confirms each line, or all of them at once, and the database checks
// every change again (apply_invoice_goods, 202612160500). «Вн расчеты» stay a reconciliation only.

/** One goods line of a read invoice. Numbers are null when the line does not show them. */
export type InvoiceLine = {
  number: number; sku: string; ean: string; name: string;
  quantity: number | null; unit: string; price: number | null; amount: number | null; certain: boolean;
};
export type InvoiceSource = {
  extractionId: string; documentId: string; title: string;
  /** The vehicle the invoice belongs to; null — the whole shipment. */
  transportId: string | null;
  /** Three-letter code of the invoice's currency, if read. */
  currency: string | null;
  lines: InvoiceLine[];
};
export type CatalogProduct = { id: string; sku: string; name: string; supplierSkus: string[]; eans: string[] };
export type ShipmentLine = {
  id: string; productId: string; transportId: string | null; quantity: number; uom: string;
  /** null — no price, or the employee may not see purchase prices. */
  price: number | null; received: boolean;
  /** The order of the line in a shipment of several orders (its project code). */
  orderCode?: string | null;
};
/** A line matched by hand (shipment_invoice_line_matches): used while the line still reads the same. */
export type ManualMatch = { extractionId: string; lineNumber: number; lineKey: string; productId: string };

type Base = { key: string; transportId: string | null };
export type GoodsRow =
  /** several: one of several lines of this product in the invoice — each stays its own line (owner 16.12.2026), with its order. */
  | Base & { kind: "add"; source: InvoiceSource; lines: InvoiceLine[]; productId: string; by: string; quantity: number; uom: string; price: number | null; several: boolean }
  | Base & { kind: "update"; source: InvoiceSource; lines: InvoiceLine[]; productId: string; by: string; quantity: number; uom: string; price: number | null; item: ShipmentLine }
  /** items: every line of the shipment it matches when the invoice line was split between orders. */
  | Base & { kind: "same"; source: InvoiceSource; lines: InvoiceLine[]; productId: string; by: string; item: ShipmentLine; items?: ShipmentLine[] }
  | Base & { kind: "remove"; item: ShipmentLine }
  /** Shown, not changed here: a received, split or differently counted line, or a removal waiting for unmatched lines. */
  | Base & { kind: "locked"; reason: string; source?: InvoiceSource; lines: InvoiceLine[]; productId: string | null; item?: ShipmentLine; quantity?: number; price?: number | null }
  | Base & { kind: "unknown"; reason: string; source: InvoiceSource; line: InvoiceLine; lineKey: string };

const num = (value: unknown) => {
  const number = typeof value === "number" ? value : typeof value === "string" && value.trim() ? Number(value.replace(",", ".")) : NaN;
  return Number.isFinite(number) ? number : null;
};
const text = (value: unknown, max = 300) => typeof value === "string" ? value.replace(/\s+/gu, " ").trim().slice(0, max) : "";
const round = (value: number, digits: number) => Math.round(value * 10 ** digits) / 10 ** digits;

/**
 * The goods lines of a recognised invoice: the lines Claude or the electronic invoice gave (invoice_items), else those
 * of a known supplier layout (commodity_invoice). Lines without a product or a positive quantity are left out.
 */
export function invoiceLinesOf(data: unknown): InvoiceLine[] {
  if (!data || typeof data !== "object") return [];
  const record = data as Record<string, unknown>;
  const lines: InvoiceLine[] = [];
  if (Array.isArray(record.invoice_items)) {
    for (const [index, raw] of record.invoice_items.entries()) {
      if (!raw || typeof raw !== "object") continue;
      const line = raw as Record<string, unknown>;
      const quantity = num(line.quantity), amount = num(line.line_total);
      lines.push({ number: num(line.line_number) ?? index + 1, sku: text(line.sku, 60), ean: text(line.ean, 14).replace(/\D/gu, ""),
        name: text(line.product_name), quantity, unit: text(line.uom, 20),
        price: num(line.unit_price) ?? (amount !== null && quantity ? round(amount / quantity, 4) : null), amount, certain: line.certain !== false });
    }
  } else {
    const invoice = record.commodity_invoice as { items?: unknown } | undefined;
    for (const [index, raw] of (Array.isArray(invoice?.items) ? invoice.items : []).entries()) {
      if (!raw || typeof raw !== "object") continue;
      const line = raw as Record<string, unknown>;
      const quantity = num(line.quantity), amount = num(line.amount);
      lines.push({ number: num(line.number) ?? index + 1, sku: text(line.sku, 60), ean: "", name: text(line.description), quantity,
        unit: text(line.unit, 20), price: amount !== null && quantity ? round(amount / quantity, 4) : null, amount,
        certain: !(Array.isArray(line.warnings) && line.warnings.length) });
    }
  }
  return lines.filter(line => (line.name || line.sku) && line.quantity !== null && line.quantity > 0);
}

/** The invoice's currency: as read with its total, or as a known supplier layout states it. */
export function invoiceCurrencyOf(data: unknown): string | null {
  if (!data || typeof data !== "object") return null;
  const record = data as { document_card?: { amount?: { currency?: unknown } }; commodity_invoice?: { currency?: unknown } };
  const code = text(record.document_card?.amount?.currency ?? record.commodity_invoice?.currency, 3).toUpperCase();
  return /^[A-Z]{3}$/u.test(code) ? code : null;
}

const code = (value: string) => value.replace(/\s+/gu, "").toLocaleUpperCase("en-US");
/** What a line is known by: its article and name. A manual match holds while the line still reads the same. */
export const lineKeyOf = (line: Pick<InvoiceLine, "sku" | "name">) => `${code(line.sku)}|${normalizeProductName(line.name)}`.slice(0, 400);

/** The supplier's article first (the invoice is the supplier's), then the barcode, the ARSEO article and the exact name. */
export function matchInvoiceLine(line: InvoiceLine, products: readonly CatalogProduct[]): { id: string; by: string } | { reason: string } {
  const sku = code(line.sku), name = normalizeProductName(line.name);
  const tries: [string, (product: CatalogProduct) => boolean][] = [
    ["артикул завода", product => !!sku && product.supplierSkus.some(value => code(value) === sku)],
    ["штрихкод", product => line.ean.length >= 8 && product.eans.includes(line.ean)],
    ["артикул ARSEO", product => !!sku && code(product.sku) === sku],
    ["наименование", product => name.length >= 4 && normalizeProductName(product.name) === name],
  ];
  for (const [by, test] of tries) {
    const found = products.filter(test);
    if (found.length === 1) return { id: found[0].id, by };
    if (found.length > 1) return { reason: `${by} подходит нескольким товарам: выберите товар` };
  }
  return { reason: "товар не найден в справочнике" };
}

/** Unit of a line as a Nexus unit; an empty unit means pieces; null — a unit the shipment cannot hold (kg, litres…). */
export function invoiceUnit(unit: string) {
  return unit.trim() ? documentUnit(unit) : "piece";
}
const same = (a: number | null, b: number | null) => a === b || (a !== null && b !== null && Math.abs(a - b) < 0.00005);
const UNIT_NAMES: Record<string, string> = { piece: "штуки", box: "коробки", layer: "слои", pallet: "паллеты", truck: "машины" };

/**
 * What confirming the invoices would do with the shipment's lines. An invoice of a vehicle speaks about that vehicle's
 * cargo; an invoice without a vehicle about the rest of the shipment. Every invoice line is its own line of the shipment:
 * two lines of one product are not added up (owner 16.12.2026: they go to different clients, each with its order).
 * One line may be split between orders (added part by part, see order-distribution.ts): it then matches the shipment's
 * lines of the product that add up to it.
 * A line the shipment has but the invoices do not is removed — only once every invoice line of that scope is matched,
 * so a line that only failed to match is never removed by «Подтвердить всё».
 */
export function planInvoiceGoods(input: {
  invoices: readonly InvoiceSource[]; products: readonly CatalogProduct[]; items: readonly ShipmentLine[]; matches?: readonly ManualMatch[];
}): GoodsRow[] {
  const invoices = input.invoices.filter(invoice => invoice.lines.length > 0);
  const ownTrucks = new Set(invoices.flatMap(invoice => invoice.transportId ? [invoice.transportId] : []));
  const scopes = [...new Set(invoices.map(invoice => invoice.transportId))];
  const manual = new Map((input.matches ?? []).map(match => [`${match.extractionId}:${match.lineNumber}`, match]));
  const rows: GoodsRow[] = [];
  for (const transportId of scopes) {
    const scopeKey = transportId ?? "-";
    const items = input.items.filter(item => transportId ? item.transportId === transportId : !item.transportId || !ownTrucks.has(item.transportId));
    const groups = new Map<string, { source: InvoiceSource; by: string; line: InvoiceLine }[]>();
    let unmatched = 0;
    for (const source of invoices.filter(invoice => invoice.transportId === transportId)) {
      for (const line of source.lines) {
        const lineKey = lineKeyOf(line);
        const chosen = manual.get(`${source.extractionId}:${line.number}`);
        const match = chosen && chosen.lineKey === lineKey && input.products.some(product => product.id === chosen.productId)
          ? { id: chosen.productId, by: "выбран вручную" } : matchInvoiceLine(line, input.products);
        if ("reason" in match) {
          unmatched++;
          rows.push({ kind: "unknown", key: `line:${source.extractionId}:${line.number}`, transportId, reason: match.reason, source, line, lineKey });
          continue;
        }
        groups.set(match.id, [...(groups.get(match.id) ?? []), { source, by: match.by, line }]);
      }
    }
    for (const [productId, entries] of groups) {
      const lines = entries.map(entry => entry.line);
      const { source, by } = entries[0];
      const own = items.filter(item => item.productId === productId);
      const units = lines.map(line => invoiceUnit(line.unit));
      const total = lines.reduce((sum, line) => sum + (line.quantity ?? 0), 0);
      const locked = (reason: string, item?: ShipmentLine): GoodsRow => ({ kind: "locked", key: `locked:${scopeKey}:${productId}`, transportId, reason, source, lines, productId, item, quantity: total });
      const unknownUnit = lines.find((_, index) => !units[index]);
      if (unknownUnit) { rows.push(locked(`единица «${unknownUnit.unit}» не подходит для поставки: внесите вручную`)); continue; }
      const add = (index: number, several: boolean): GoodsRow => ({ kind: "add", key: `add:${entries[index].source.extractionId}:${lines[index].number}`, transportId,
        source: entries[index].source, lines: [lines[index]], productId, by: entries[index].by, quantity: lines[index].quantity!, uom: units[index]!, price: lines[index].price, several });
      // Split between orders: lines of one vehicle, each in its own order, adding up to the invoice's; unit and price the same.
      const splitSame = () => own.length > 1 && new Set(own.map(item => item.transportId)).size === 1
        && own.every(item => item.orderCode) && new Set(own.map(item => item.orderCode)).size === own.length
        && own.every(item => item.uom === units[0]) && units.every(unit => unit === units[0]) && same(own.reduce((sum, item) => sum + item.quantity, 0), total)
        && lines.every(line => line.price === null || own.every(item => same(item.price, line.price)));
      if (entries.length > 1) {
        if (!own.length) { entries.forEach((_, index) => rows.push(add(index, true))); continue; }
        // Already added line by line: each line has its own line in the shipment with the same quantity (and price).
        const byQuantity = (a: number, b: number) => a - b;
        const wanted = lines.map((line, index) => ({ line, index })).sort((a, b) => byQuantity(a.line.quantity!, b.line.quantity!));
        const have = [...own].sort((a, b) => byQuantity(a.quantity, b.quantity));
        if (have.length === wanted.length && wanted.every(({ line, index }, at) => same(have[at].quantity, line.quantity)
          && have[at].uom === units[index] && (line.price === null || same(have[at].price, line.price)))) {
          wanted.forEach(({ index }, at) => rows.push({ kind: "same", key: `same:${have[at].id}`, transportId, source: entries[index].source, lines: [lines[index]], productId, by: entries[index].by, item: have[at] }));
          continue;
        }
        if (splitSame()) { rows.push({ kind: "same", key: `same:${own[0].id}`, transportId, source, lines, productId, by, item: own[0], items: own }); continue; }
        rows.push(locked("товар в нескольких строках инвойса и поставки: сверьте и измените вручную"));
        continue;
      }
      const [line] = lines, uom = units[0]!, quantity = line.quantity!, price = line.price;
      if (!own.length) { rows.push(add(0, false)); continue; }
      if (own.length > 1) {
        if (splitSame()) rows.push({ kind: "same", key: `same:${own[0].id}`, transportId, source, lines, productId, by, item: own[0], items: own });
        else rows.push(locked("товар разбит на несколько позиций (по автомобилям или заказам) и не совпадает с инвойсом: измените вручную"));
        continue;
      }
      const [item] = own;
      // Without a price in the invoice (or without the right to see prices: the caller drops them) the price is not compared.
      const priceSame = price === null || same(item.price, price);
      if (same(item.quantity, quantity) && priceSame && item.uom === uom) { rows.push({ kind: "same", key: `same:${item.id}`, transportId, source, lines, productId, by, item }); continue; }
      if (item.uom !== uom) { rows.push(locked(`в поставке ${UNIT_NAMES[item.uom] ?? item.uom}, в инвойсе ${UNIT_NAMES[uom] ?? uom}: измените вручную`, item)); continue; }
      if (item.received && !same(item.quantity, quantity)) { rows.push(locked("уже принято на склад: количество не меняется", item)); continue; }
      rows.push({ kind: "update", key: `update:${item.id}`, transportId, source, lines, productId, by, quantity, uom, price, item });
    }
    for (const item of items.filter(item => !groups.has(item.productId))) {
      if (item.received) rows.push({ kind: "locked", key: `locked:${item.id}`, transportId, reason: "нет в инвойсе, но уже принято на склад", lines: [], productId: item.productId, item });
      else if (unmatched) rows.push({ kind: "locked", key: `locked:${item.id}`, transportId, reason: "нет в инвойсе: удаление — после сопоставления всех строк инвойса", lines: [], productId: item.productId, item });
      else rows.push({ kind: "remove", key: `remove:${item.id}`, transportId, item });
    }
  }
  return rows;
}

/** Rows a confirmation changes. */
export const actionable = (row: GoodsRow): row is Extract<GoodsRow, { kind: "add" | "update" | "remove" }> => row.kind === "add" || row.kind === "update" || row.kind === "remove";

/** One line for the folded block: «строк 12 · совпадает 8 · изменится 3 · не найдено 1». */
export function goodsSummary(rows: readonly GoodsRow[]) {
  const count = (kind: GoodsRow["kind"]) => rows.filter(row => row.kind === kind).length;
  const lines = rows.reduce((sum, row) => sum + (row.kind === "unknown" ? 1 : "lines" in row ? row.lines.length : 0), 0);
  const parts = [`строк инвойса ${lines}`, count("same") && `совпадает ${count("same")}`, count("add") && `добавится ${count("add")}`,
    count("update") && `изменится ${count("update")}`, count("remove") && `удалится ${count("remove")}`, count("unknown") && `не найдено ${count("unknown")}`,
    count("locked") && `вручную ${count("locked")}`].filter(Boolean);
  return parts.join(" · ");
}
