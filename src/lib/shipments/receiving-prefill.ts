// The receiving form filled in from the documents of the truck (owner request 30.12.2026): quantities and expiries from
// the warehouse's receiving sheet, batch numbers from the supplier's packing list, joined by the product and the expiry.
// A proposal only: the employee checks every row and completes the receipt, the database checks it again. What the
// documents do not say for sure is left empty and named in a note — nothing is guessed. Pure functions, no writes.
import { isReceivingLots, type ReceivingLot } from "../document-extraction/receiving-lots.ts";
import type { ReceivingRow } from "./expected-batches.ts";
import { namesOrder, projectCodes } from "./order-workbook.ts";

export type PrefillItem = {
  id: string; productId: string; sku: string;
  /** Articles and barcodes of the product. */
  codes: string[];
  quantity: number; uom: string; orderCode: string | null;
};
export type PrefillSource = {
  documentId: string; title: string; date: string | null; confirmed: boolean; transportId: string | null;
  kind: "receipt" | "packing"; lots: ReceivingLot[]; warnings: string[];
};
export type PrefillRow = ReceivingRow & { accepted: string };
export type ReceivingPrefill = {
  /** The documents the form was filled in from. */
  sources: PrefillSource[];
  rows: Map<string, PrefillRow[]>;
  notes: Map<string, string[]>;
  /** About the truck as a whole: lines of the sheet that fit no item, documents that were not used. */
  general: string[];
};

/** A row of shipment_source_extractions with its document, as the pages select it. */
export type PrefillReading = {
  document_id: string; document_version_id: string; shipment_transport_id: string | null; status: string; receiving_lots: unknown;
  document: PrefillDocument | PrefillDocument[] | null;
};
type PrefillDocument = { title: string; document_date: string | null; archived_at: string | null; status: string; versions: { id: string; is_current: boolean }[] | null };

const one = <T,>(value: T | T[] | null) => Array.isArray(value) ? value[0] ?? null : value;

/** The read documents with batches: the current version only, neither archived nor rejected. */
export function prefillSources(readings: readonly PrefillReading[]): PrefillSource[] {
  return readings.flatMap(reading => {
    const document = one(reading.document), lots = reading.receiving_lots;
    if (!["extracted", "needs_review", "confirmed"].includes(reading.status) || !isReceivingLots(lots) || !lots.items.length) return [];
    if (!document || document.archived_at || document.status === "rejected" || !document.versions?.some(version => version.is_current && version.id === reading.document_version_id)) return [];
    return [{ documentId: reading.document_id, title: document.title, date: document.document_date, confirmed: reading.status === "confirmed",
      transportId: reading.shipment_transport_id, kind: lots.kind, lots: lots.items, warnings: lots.warnings }];
  }).sort((a, b) => a.title.localeCompare(b.title, "ru"));
}

const code = (value: string) => value.replace(/\s+/gu, "").toLocaleUpperCase("en-US");
const key = (value: string) => value.trim().toLocaleUpperCase("en-US");
const pieces = (value: number) => `${value.toLocaleString("ru-RU", { maximumFractionDigits: 3 }).replace(/\u00a0/gu, " ")}`;
const day = (value: string | null) => value ? value.split("-").reverse().join(".") : "без срока";
const equal = (a: number, b: number) => Math.abs(a - b) < 0.0005;
const total = <T,>(rows: readonly T[], value: (row: T) => number) => Math.round(rows.reduce((sum, row) => sum + value(row), 0) * 1000) / 1000;
const UNIT: Record<string, string> = { piece: "шт.", box: "кор." };

type Line = { quantity: number; fact: number | null; expiry: string | null; manufactured: string | null; lot: string; order: string; remark: string; certain: boolean };

/** The line in the unit of the shipment's item; null — the document does not count in this unit. */
function lineOf(lot: ReceivingLot, uom: string): Line | null {
  const quantity = uom === "piece" ? lot.quantity : uom === "box" ? lot.boxes : null;
  if (!quantity) return null;
  // The warehouse writes pieces; for an item in boxes they are converted only when the box holds a whole number of them.
  const perBox = lot.quantity && lot.boxes ? lot.quantity / lot.boxes : 0;
  const fact = lot.fact === null ? null : uom === "piece" ? lot.fact : perBox && Number.isInteger(lot.fact / perBox) ? lot.fact / perBox : null;
  return { quantity, fact, expiry: lot.expiry, manufactured: lot.manufactured, lot: lot.lot.trim(), order: lot.order, remark: lot.remark, certain: lot.certain };
}

/** The same line read from two documents (a sheet and its copy) counts once; two such lines of one document are two. */
function withoutCopies(sources: readonly PrefillSource[]): ReceivingLot[] {
  const result: ReceivingLot[] = [], counted = new Map<string, number>();
  for (const source of sources) {
    const own = new Map<string, number>();
    for (const lot of source.lots) {
      const id = [code(lot.sku || lot.ean || lot.name), lot.quantity, lot.boxes, lot.expiry, key(lot.lot), key(lot.order)].join("|");
      own.set(id, (own.get(id) ?? 0) + 1);
      if ((counted.get(id) ?? 0) >= own.get(id)!) continue;
      counted.set(id, own.get(id)!);
      result.push(lot);
    }
  }
  return result;
}

/**
 * Which item each line belongs to when a product stands in several items (orders of different customers): the order named
 * in the line first, then the quantities — the lines of an item add up to it. Null when the quantities allow different
 * answers or none.
 */
export function shareLines(lines: readonly Line[], items: readonly PrefillItem[]): Line[][] | null {
  if (items.length === 1) return [[...lines]];
  const choices = lines.map(line => {
    const named = line.order ? items.flatMap((item, index) => item.orderCode && namesOrder(line.order, projectCodes(item.orderCode)) ? [index] : []) : [];
    return named.length ? named : items.map((_, index) => index);
  });
  // Every line names its order: that is the answer, even when the quantities differ (the difference is then shown).
  if (choices.every(choice => choice.length === 1)) return items.map((_, index) => lines.filter((_line, at) => choices[at][0] === index));
  const left = items.map(item => item.quantity), picked: number[] = [], found = new Map<string, Line[][]>();
  let steps = 0;
  const visit = (at: number) => {
    if (found.size > 1 || ++steps > 50_000) return;
    if (at === lines.length) {
      if (!left.every(rest => equal(rest, 0))) return;
      const shares = items.map((_, index) => lines.filter((_line, line) => picked[line] === index));
      // Lines that read the same are interchangeable: exchanging them is not another answer.
      found.set(shares.map(share => share.map(line => `${line.quantity}:${line.fact}:${line.expiry}:${line.lot}`).sort().join(",")).join("|"), shares);
      return;
    }
    for (const index of choices[at]) {
      if (left[index] + 0.0005 < lines[at].quantity) continue;
      left[index] -= lines[at].quantity; picked[at] = index;
      visit(at + 1);
      left[index] += lines[at].quantity;
    }
  };
  visit(0);
  return found.size === 1 && steps <= 50_000 ? [...found.values()][0] : null;
}

const listed = (lines: readonly Line[], unit: string) => lines.map(line => `${line.lot ? `партия ${line.lot} — ` : ""}${pieces(line.quantity)} ${unit} ${line.expiry ? `до ${day(line.expiry)}` : "без срока"}`).join("; ");

/** Rows of one item: a batch with one expiry is one row (the database refuses the same batch twice in an item). */
function rowsOf(lines: readonly { line: Line; lot: string; expiry: string | null; manufactured: string | null }[]): PrefillRow[] {
  const rows = new Map<string, { expected: number; accepted: number; batch: string; expiry: string; manufactured: string }>();
  for (const [index, { line, lot, expiry, manufactured }] of lines.entries()) {
    const id = lot ? `${key(lot)}|${expiry ?? ""}` : `line ${index}`;
    const row = rows.get(id) ?? { expected: 0, accepted: 0, batch: lot, expiry: expiry ?? "", manufactured: manufactured ?? "" };
    row.expected += line.quantity; row.accepted += line.fact ?? line.quantity;
    rows.set(id, row);
  }
  const text = (value: number) => String(Math.round(value * 1000) / 1000);
  return [...rows.values()].map(row => ({ expected: text(row.expected), accepted: text(row.accepted), batch: row.batch, expiry: row.expiry, manufactured: row.manufactured, code: null }));
}

/**
 * The first rows of the receiving form of one truck. `transports` are the active trucks of the shipment: a document that
 * is bound to another truck is not used; one that is bound to none is used when the truck is the only one, and an
 * unbound packing list also when the truck has no packing list of its own (its batches are looked up by product and
 * expiry, so a line of another truck is not taken for this one).
 */
export function prefillReceiving(items: readonly PrefillItem[], sources: readonly PrefillSource[], transportId: string, transports: readonly string[]): ReceivingPrefill {
  const result: ReceivingPrefill = { sources: [], rows: new Map(), notes: new Map(), general: [] };
  const single = transports.length <= 1;
  const own = (kind: PrefillSource["kind"]) => sources.filter(source => source.kind === kind && (source.transportId === transportId || (single && !source.transportId)));
  const unbound = (kind: PrefillSource["kind"]) => single ? [] : sources.filter(source => source.kind === kind && !source.transportId);
  const receipts = own("receipt");
  // A packing list of no truck may speak of another one too: its quantities are not compared with this truck's.
  const ownPacking = own("packing").length > 0, packing = ownPacking ? own("packing") : unbound("packing");
  if (!receipts.length) for (const source of unbound("receipt")) {
    result.general.push(`Лист приёмки «${source.title}» не привязан к машине: укажите машину в карточке документа, и форма заполнится по нему.`);
  }
  if (!items.length || !(receipts.length || packing.length)) return result;

  const fits = (lot: ReceivingLot, item: PrefillItem) => {
    const codes = [item.sku, ...item.codes].map(code);
    return !!(lot.sku && codes.includes(code(lot.sku))) || !!(lot.ean && codes.includes(lot.ean));
  };
  const sheet = withoutCopies(receipts), delivered = withoutCopies(packing);
  const products = [...new Set(items.map(item => item.productId))].map(id => items.filter(item => item.productId === id));
  const note = (item: PrefillItem, text: string) => {
    const notes = result.notes.get(item.id) ?? [];
    if (!notes.includes(text)) result.notes.set(item.id, [...notes, text]);
  };
  const used = new Set<PrefillSource["kind"]>();

  for (const group of products) {
    const uom = group[0].uom, unit = UNIT[uom] ?? "";
    if (group.some(item => item.uom !== uom) || !unit) continue;
    const read = (lots: readonly ReceivingLot[]) => lots.filter(lot => fits(lot, group[0])).flatMap(lot => lineOf(lot, uom) ?? []);
    const lines = read(sheet), lots = read(delivered).filter(line => line.lot);
    if (!lines.length) {
      if (receipts.length) for (const item of group) note(item, "В листе приёмки этой позиции нет: проверьте, пришла ли она.");
      if (!lots.length) continue;
      // Without the warehouse's sheet: one batch for all of the product, or batches that share out between the items in one way.
      const batches = [...new Set(lots.map(lot => `${key(lot.lot)}|${lot.expiry}`))];
      const come = total(lots, lot => lot.quantity), wanted = total(group, item => item.quantity);
      const shares = batches.length === 1 ? group.map(item => [{ ...lots[0], quantity: item.quantity }]) : ownPacking || equal(come, wanted) ? shareLines(lots, group) : null;
      if (!shares) { for (const item of group) note(item, `Партии по упаковочному листу: ${listed(lots, unit)}. Распределите их по заказам вручную.`); continue; }
      group.forEach((item, index) => {
        result.rows.set(item.id, rowsOf(shares[index].map(line => ({ line, lot: line.lot, expiry: line.expiry, manufactured: line.manufactured }))));
        if (ownPacking && !equal(come, wanted)) note(item, `По упаковочному листу ${pieces(come)} ${unit}, в поставке ${pieces(wanted)} ${unit}: проверьте количество.`);
        if (shares[index].some(line => !line.certain)) note(item, "Строка упаковочного листа плохо читается: сверьте её с оригиналом.");
      });
      used.add("packing");
      continue;
    }

    used.add("receipt");
    const shares = shareLines(lines, group);
    if (!shares) { for (const item of group) note(item, `В листе приёмки: ${listed(lines, unit)}. Распределите по заказам вручную.`); continue; }
    group.forEach((item, index) => {
      const share = shares[index];
      if (!share.length) { note(item, "В листе приёмки этой позиции нет: проверьте, пришла ли она."); return; }
      result.rows.set(item.id, rowsOf(share.map(line => {
        if (line.lot) return { line, lot: line.lot, expiry: line.expiry, manufactured: line.manufactured };
        const all = [...new Map(lots.map(lot => [`${key(lot.lot)}|${lot.expiry}`, lot])).values()];
        const same = line.expiry ? all.filter(lot => lot.expiry === line.expiry) : all;
        const exact = same.length > 1 ? same.filter(lot => equal(lot.quantity, line.quantity)) : same;
        if (exact.length === 1) { used.add("packing"); return { line, lot: exact[0].lot, expiry: exact[0].expiry ?? line.expiry, manufactured: exact[0].manufactured ?? line.manufactured }; }
        if (all.length) note(item, same.length > 1
          ? `В упаковочном листе несколько партий ${line.expiry ? `до ${day(line.expiry)}` : "этого товара"}: ${same.map(lot => lot.lot).join(", ")}. Выберите номер по коробкам.`
          : `Срока ${day(line.expiry)} нет в упаковочном листе (там: ${[...new Set(all.map(lot => day(lot.expiry)))].join(", ")}). Проверьте коробки и укажите номер партии.`);
        else if (delivered.length) note(item, "В упаковочном листе этого товара нет: укажите номер партии по коробкам.");
        return { line, lot: "", expiry: line.expiry, manufactured: line.manufactured };
      })));
      const expected = total(share, line => line.quantity);
      if (!equal(expected, item.quantity)) note(item, `В листе приёмки ${pieces(expected)} ${unit}, в поставке ${pieces(item.quantity)} ${unit}: поправьте количество «По документу».`);
      for (const line of share) {
        if (line.fact !== null && !equal(line.fact, line.quantity)) note(item, `Склад записал факт ${pieces(line.fact)} вместо ${pieces(line.quantity)} ${unit}: укажите причину расхождения.`);
        if (line.remark) note(item, `Пометка склада: ${line.remark}`);
      }
      if (share.some(line => !line.certain)) note(item, "Строка листа приёмки плохо читается: сверьте её с оригиналом.");
    });
    // The same batches by both documents: the warehouse's quantity against the supplier's, expiry by expiry.
    if (!ownPacking) continue;
    for (const expiry of new Set(lines.map(line => line.expiry))) {
      const said = lots.filter(lot => lot.expiry === expiry);
      if (!expiry || !said.length) continue;
      const here = total(lines.filter(line => line.expiry === expiry), line => line.quantity), there = total(said, lot => lot.quantity);
      if (!equal(here, there)) for (const [index, item] of group.entries()) if (shares[index].some(line => line.expiry === expiry)) {
        note(item, `Со сроком до ${day(expiry)}: в листе приёмки ${pieces(here)} ${unit}, в упаковочном листе ${pieces(there)} ${unit}`);
      }
    }
    for (const expiry of new Set(lots.map(lot => lot.expiry))) if (expiry && !lines.some(line => line.expiry === expiry)) {
      for (const item of group) note(item, `В упаковочном листе есть партия до ${day(expiry)}, а в листе приёмки её нет.`);
    }
  }
  if (used.has("receipt") && !delivered.length) {
    result.general.push("Номеров партий нет: в листе приёмки их не пишут, а упаковочный лист этой машины ещё не прочитан. Прочитайте его или укажите номера по коробкам.");
  }
  for (const lot of sheet) if (!items.some(item => fits(lot, item))) {
    result.general.push(`В листе приёмки есть товар, которого нет в машине: ${[lot.sku, lot.name].filter(Boolean).join(" · ")}${lot.quantity ? `, ${pieces(lot.quantity)} шт.` : "."}`);
  }
  result.sources = [...(used.has("receipt") ? receipts : []), ...(used.has("packing") ? packing : [])];
  for (const source of result.sources) for (const warning of source.warnings) result.general.push(`«${source.title}»: ${warning}`);
  return result;
}
