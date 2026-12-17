// «Распределение заказов» (owner decision 16.12.2026): a table of the shipment folder that splits each truck's goods
// between the orders of the project code. A block per truck («TRUCK #1»), a row per article, a column per order
// («AB-50»; «Cd12, 13» is one column for two orders) holding pallets or pieces. Read from Google only, never written.
// The invoice line of a truck is split between its orders in proportion to that row: the employee checks the parts,
// picks the order where a column names two, and confirms (apply_invoice_goods checks that the parts add up).
import type { Cell } from "../reference-import/normalize.ts";
import { projectCodes, workbookArticle, workbookNumber } from "./order-workbook.ts";

export type DistributionColumn = { label: string; orders: string[] };
/** amounts: by column index, 0 where the order takes none of the row. */
export type DistributionRow = { sku: string; name: string; amounts: number[] };
export type DistributionTruck = { number: number; unit: string; columns: DistributionColumn[]; rows: DistributionRow[] };

const text = (value: Cell | undefined) => String(value ?? "").normalize("NFKC").replace(/\s+/gu, " ").trim();
const TRUCK = /^(?:truck|машина|фура|автомобиль|авто)\s*(?:№|#|no\.?)?\s*(\d{1,2})$/iu;
const ARTICLE = /^(?:art\.?|article|артикул(?: .*)?)$/iu;
const END = /^(?:grand\s+)?total\b|^итого\b|^всего\b/iu;

/**
 * The orders a column header names: «AB-50» → [AB-50]; «Cd12, 13» → [Cd-12, Cd-13] (a bare number takes the letters of
 * the code before it). Codes are compared as letters and number («EF6» is «EF-06»); a header naming none is no order.
 */
export function headerOrders(header: string, codes: readonly string[]): string[] {
  const known = codes.map(code => ({ code, parsed: projectCodes(code) })).filter(entry => entry.parsed.length === 1)
    .map(entry => ({ code: entry.code, prefix: entry.parsed[0].prefix.toLocaleLowerCase("en"), number: entry.parsed[0].number }));
  const found: string[] = [];
  let letters = "";
  for (const token of text(header).split(/[,;/+&]|\s+и\s+/u).map(part => part.trim()).filter(Boolean)) {
    const match = token.match(/^(\p{L}{1,12})?(?:x|-|\s)?(\d{1,4})$/u);
    if (!match) continue;
    letters = match[1] ? match[1].toLocaleLowerCase("en") : letters;
    if (!letters) continue;
    const prefix = letters, number = Number(match[2]);
    const code = known.find(entry => (entry.prefix === prefix || `${entry.prefix}x` === prefix) && entry.number === number);
    if (code && !found.includes(code.code)) found.push(code.code);
  }
  return found;
}

/** Every truck block of the first sheet. Rows end at «TOTAL» / «Итого», a blank article or the next block. */
export function parseOrderDistribution(rows: Cell[][], codes: readonly string[]): DistributionTruck[] {
  const trucks: DistributionTruck[] = [];
  for (let r = 0; r < rows.length; r++) {
    const row = rows[r] ?? [];
    const nameColumn = row.findIndex(cell => TRUCK.test(text(cell)));
    if (nameColumn < 0) continue;
    const number = Number(text(row[nameColumn]).match(TRUCK)![1]);
    const skuColumn = row.findIndex(cell => ARTICLE.test(text(cell)));
    const columns: (DistributionColumn & { column: number })[] = [];
    row.forEach((cell, column) => {
      if (column <= nameColumn) return;
      const orders = headerOrders(text(cell), codes);
      if (orders.length) columns.push({ column, label: text(cell), orders });
    });
    const unit = row.some(cell => /\bpal(?:lets?)?\b|паллет|(?<!\p{L})пал(?!\p{L})/iu.test(text(cell))) ? "пал" : "";
    const block: DistributionTruck = { number, unit, columns: columns.map(({ label, orders }) => ({ label, orders })), rows: [] };
    for (let next = r + 1; next < rows.length; next++) {
      const line = rows[next] ?? [];
      if (line.some(cell => TRUCK.test(text(cell)))) break;
      const name = text(line[nameColumn]);
      const sku = skuColumn >= 0 ? workbookArticle(line[skuColumn]) : "";
      if (END.test(name) || END.test(sku)) break;
      if (!sku && !name) { if (block.rows.length) break; continue; }
      const amounts = columns.map(({ column }) => Math.max(workbookNumber(line[column]) ?? 0, 0));
      if (amounts.some(amount => amount > 0)) block.rows.push({ sku, name, amounts });
    }
    if (block.columns.length && block.rows.length && !trucks.some(truck => truck.number === number)) trucks.push(block);
  }
  return trucks;
}

/** A suggested part of an invoice line: the orders of its column (two — the employee picks one), its quantity. */
export type SuggestedPart = { orders: string[]; label: string; amount: number; quantity: number };

/** Quantities in proportion to the amounts, adding up exactly to the line: the rounding rest goes to the largest part. */
export function proportional(quantity: number, amounts: readonly number[]): number[] {
  const total = amounts.reduce((sum, amount) => sum + amount, 0);
  if (total <= 0) return amounts.map(() => 0);
  const whole = Number.isInteger(quantity);
  const round = (value: number) => whole ? Math.round(value) : Math.round(value * 1000) / 1000;
  const parts = amounts.map(amount => round(quantity * amount / total));
  const rest = round(quantity - parts.reduce((sum, part) => sum + part, 0));
  if (rest !== 0) { const largest = amounts.indexOf(Math.max(...amounts)); parts[largest] = round(parts[largest] + rest); }
  return parts;
}

/**
 * The parts of each invoice line of one truck, from its block: pass every line of the truck's invoices (added or not),
 * so lines and rows of a product pair in their order (two lines of one product are two rows). One line takes every row
 * of its product; other counts suggest nothing. Keyed by the line's key.
 */
export function suggestParts(
  lines: readonly { key: string; productId: string; quantity: number }[],
  truck: DistributionTruck,
  productOf: (row: DistributionRow) => string | null,
): Map<string, SuggestedPart[]> {
  const rowsOf = new Map<string, DistributionRow[]>();
  for (const row of truck.rows) {
    const productId = productOf(row);
    if (productId) rowsOf.set(productId, [...(rowsOf.get(productId) ?? []), row]);
  }
  const linesOf = new Map<string, typeof lines[number][]>();
  for (const line of lines) linesOf.set(line.productId, [...(linesOf.get(line.productId) ?? []), line]);
  const result = new Map<string, SuggestedPart[]>();
  for (const [productId, own] of linesOf) {
    const rows = rowsOf.get(productId) ?? [];
    if (!rows.length || (own.length > 1 && own.length !== rows.length)) continue;
    own.forEach((line, index) => {
      const amounts = truck.columns.map((_, column) => (own.length === 1 ? rows : [rows[index]]).reduce((sum, row) => sum + row.amounts[column], 0));
      const used = truck.columns.map((column, at) => ({ ...column, amount: amounts[at] })).filter(column => column.amount > 0);
      if (!used.length || line.quantity <= 0) return;
      const quantities = proportional(line.quantity, used.map(column => column.amount));
      result.set(line.key, used.map((column, at) => ({ orders: column.orders, label: column.label, amount: column.amount, quantity: quantities[at] })));
    });
  }
  return result;
}
