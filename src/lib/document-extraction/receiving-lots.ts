// Goods by batch as a document names them (owner request 30.12.2026): the lines of the supplier's packing list or
// delivery note (batch number and expiry of every batch) and of the sheet the warehouse fills in by hand when a truck
// is unloaded («Лист приёмки»: what should have come, what came, the expiry on the boxes). Stored as
// extracted_data.receiving_lots. They only fill in the receiving form (shipments/receiving-prefill.ts); the employee
// checks it and completes the receipt. Nothing here changes stock, quantities or the shipment.

/** Document type «Лист приёмки» (202612310100) and what the reader calls such a document. */
export const WAREHOUSE_RECEIPT = "warehouse_receipt";

export type ReceivingLot = {
  sku: string; ean: string; name: string;
  /** The customer order named in the line, as written («Клиент AB-50»). */
  order: string;
  /** Pieces by the document. */
  quantity: number | null; boxes: number | null; pallets: number | null;
  lot: string; manufactured: string | null; expiry: string | null;
  /** Pieces that really came, when the warehouse wrote them; null — the column is empty. */
  fact: number | null;
  remark: string; certain: boolean;
};
export type ReceivingLots = { kind: "packing" | "receipt"; items: ReceivingLot[]; warnings: string[] };

export function isReceivingLots(value: unknown): value is ReceivingLots {
  if (!value || typeof value !== "object") return false;
  const data = value as ReceivingLots;
  const number = (item: unknown) => item === null || (typeof item === "number" && Number.isFinite(item) && item >= 0);
  const day = (item: unknown) => item === null || (typeof item === "string" && isoDay(item) !== null);
  return ["packing", "receipt"].includes(data.kind) && Array.isArray(data.warnings) && data.warnings.every(item => typeof item === "string")
    && Array.isArray(data.items) && data.items.every(item => item && [item.sku, item.ean, item.name, item.order, item.lot, item.remark].every(text => typeof text === "string")
      && [item.quantity, item.boxes, item.pallets, item.fact].every(number) && [item.manufactured, item.expiry].every(day) && typeof item.certain === "boolean");
}

export function isoDay(value: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(value)) return null;
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value ? null : value;
}

/** The lines with what makes them doubtful: lines that were hard to read, a printed total they do not add up to. */
export function receivingLots(kind: ReceivingLots["kind"], items: ReceivingLot[], total: number | null): ReceivingLots {
  const warnings: string[] = [];
  const doubtful = items.flatMap((item, index) => item.certain ? [] : [index + 1]);
  if (doubtful.length) warnings.push(`Плохо читаются строки: ${doubtful.join(", ")}. Сверьте их с оригиналом.`);
  const sum = items.reduce((all, item) => all + (item.quantity ?? 0), 0);
  if (total !== null && Math.abs(sum - total) > 0.0005) {
    warnings.push(`Сумма строк ${amount(sum)} не сходится с итогом документа ${amount(total)}: сверьте строки с оригиналом.`);
  }
  // The warehouse's column is «факт» only when something is written in it: a sheet printed with zeros was not filled in.
  const filled = kind === "receipt" && items.some(item => (item.fact ?? 0) > 0);
  return { kind, items: items.map(item => ({ ...item, fact: filled ? item.fact : null })), warnings };
}

const amount = (value: number) => value.toLocaleString("ru-RU", { maximumFractionDigits: 3 }).replace(/\u00a0/gu, " ");
const russianDay = (value: string) => isoDay(value.split(".").reverse().join("-"));

/**
 * Batches of a despatch note with a text layer: «Ln SKU EAN Description boxes (pieces) weight expiry lot». Null when a
 * goods line does not show them all: a part of the batches would look like all of them.
 */
export function parseDespatchLots(raw: string): ReceivingLots | null {
  if (!/\bD[EI]SPATCH\s+NOTE\b/iu.test(raw)) return null;
  const lines = raw.split(/\r?\n/u).filter(line => /^\s*\d+\s+\d{5,10}\s+\d{12,14}\b/u.test(line));
  const items: ReceivingLot[] = [];
  for (const line of lines) {
    const match = line.match(/^\s*\d+\s+(\d{5,10})\s+(\d{12,14})\s+(.*?)\s+(\d+)\s*\(\s*(\d+)\s*\)\s*[\d.,]+\s+(\d{2}\.\d{2}\.\d{4})\s+([A-Z0-9][A-Z0-9/-]{2,39})\s*$/iu);
    const expiry = match ? russianDay(match[6]) : null;
    if (!match || !expiry) return null;
    items.push({ sku: match[1], ean: match[2], name: match[3].trim(), order: "", quantity: Number(match[5]), boxes: Number(match[4]), pallets: null,
      lot: match[7], manufactured: null, expiry, fact: null, remark: "", certain: true });
  }
  if (!items.length) return null;
  const totals = [...raw.matchAll(/\bTotal\s*:\s*\d+\s*\(\s*(\d+)\s*\)/giu)];
  return receivingLots("packing", items, totals.length === 1 ? Number(totals[0][1]) : null);
}
