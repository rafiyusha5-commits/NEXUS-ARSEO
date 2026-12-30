import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { ReceivingLot } from "../../src/lib/document-extraction/receiving-lots.ts";
import { prefillReceiving, prefillSources, type PrefillItem, type PrefillReading, type PrefillSource } from "../../src/lib/shipments/receiving-prefill.ts";

// Synthetic products, orders and batches only.
const item = (id: string, quantity: number, extra: Partial<PrefillItem> = {}): PrefillItem => ({ id, productId: "p1", sku: "100001", codes: ["100001", "4600000000017"], quantity, uom: "piece", orderCode: null, ...extra });
const lot = (quantity: number, expiry: string | null, extra: Partial<ReceivingLot> = {}): ReceivingLot => ({ sku: "100001", ean: "", name: "Synthetic bar", order: "", quantity, boxes: quantity / 20, pallets: null,
  lot: "", manufactured: null, expiry, fact: null, remark: "", certain: true, ...extra });
const source = (kind: "receipt" | "packing", lots: ReceivingLot[], extra: Partial<PrefillSource> = {}): PrefillSource => ({ documentId: kind, title: kind === "receipt" ? "Приход" : "WZ", date: null, confirmed: true,
  transportId: "t1", kind, lots, warnings: [], ...extra });
const fill = (items: PrefillItem[], sources: PrefillSource[], transports = ["t1", "t2"]) => prefillReceiving(items, sources, "t1", transports);
const rows = (result: ReturnType<typeof fill>, id: string) => (result.rows.get(id) ?? []).map(row => [row.expected, row.accepted, row.batch, row.expiry]);

describe("receiving form filled in from the documents of the truck", () => {
  it("takes quantities and expiries from the sheet and batch numbers from the packing list", () => {
    const result = fill([item("i1", 600)], [source("receipt", [lot(400, "2031-08-25"), lot(200, "2031-09-20")]),
      source("packing", [lot(400, "2031-08-25", { lot: "310825" }), lot(200, "2031-09-20", { lot: "310920", manufactured: "2030-09-20" })])]);
    assert.deepEqual(rows(result, "i1"), [["400", "400", "310825", "2031-08-25"], ["200", "200", "310920", "2031-09-20"]]);
    assert.equal(result.rows.get("i1")?.[1].manufactured, "2030-09-20");
    assert.deepEqual([...result.notes], []);
    assert.deepEqual(result.general, []);
    assert.deepEqual(result.sources.map(used => used.kind), ["receipt", "packing"]);
  });

  it("shares the lines of one product between the orders named in the sheet, one batch between two orders", () => {
    const items = [item("a", 1000, { orderCode: "AB-50" }), item("c", 1200, { orderCode: "Cd-12" })];
    const result = fill(items, [source("receipt", [lot(800, "2031-10-14", { order: "Клиент AB-50" }), lot(200, "2031-10-27", { order: "Клиент AB-50" }), lot(1200, "2031-10-27", { order: "К2 Cd12-x" })]),
      source("packing", [lot(800, "2031-10-14", { lot: "L1" }), lot(1400, "2031-10-27", { lot: "L2" })])]);
    assert.deepEqual(rows(result, "a"), [["800", "800", "L1", "2031-10-14"], ["200", "200", "L2", "2031-10-27"]]);
    assert.deepEqual(rows(result, "c"), [["1200", "1200", "L2", "2031-10-27"]]);
    assert.deepEqual([...result.notes], []);
  });

  it("without order names shares lines by the quantities only when there is one way to do it", () => {
    const items = [item("a", 1000), item("c", 1200)];
    const one = fill(items, [source("receipt", [lot(800, "2031-10-14"), lot(200, "2031-10-27"), lot(1200, "2031-11-30")])]);
    assert.deepEqual([rows(one, "a").length, rows(one, "c").length], [2, 1]);
    // 600 + 400 and 700 + 300 may go either way round: nothing is guessed, the lines are named.
    const many = fill([item("a", 1000), item("c", 1000)], [source("receipt", [lot(600, "2031-10-14"), lot(400, "2031-10-27"), lot(700, "2031-11-30"), lot(300, "2031-12-31")])]);
    assert.equal(many.rows.size, 0);
    assert.match(many.notes.get("a")![0], /^В листе приёмки: 600 шт\. до 14\.10\.2031; .*Распределите по заказам вручную\.$/u);
    // Two orders with the same lines: which is whose does not matter.
    const twins = fill([item("a", 500), item("c", 500)], [source("receipt", [lot(500, "2031-10-14"), lot(500, "2031-10-14")])]);
    assert.deepEqual([rows(twins, "a"), rows(twins, "c")], [[["500", "500", "", "2031-10-14"]], [["500", "500", "", "2031-10-14"]]]);
  });

  it("names what differs: the fact, the quantity of the shipment, the packing list, a remark, a doubtful line", () => {
    const result = fill([item("i1", 420)], [source("receipt", [lot(400, "2031-08-25", { fact: 390, remark: "бой 10", certain: false })]),
      source("packing", [lot(410, "2031-08-25", { lot: "L1" }), lot(10, "2031-09-30", { lot: "L2" })])]);
    assert.deepEqual(rows(result, "i1"), [["400", "390", "L1", "2031-08-25"]]);
    assert.deepEqual(result.notes.get("i1"), [
      "В листе приёмки 400 шт., в поставке 420 шт.: поправьте количество «По документу».",
      "Склад записал факт 390 вместо 400 шт.: укажите причину расхождения.",
      "Пометка склада: бой 10",
      "Строка листа приёмки плохо читается: сверьте её с оригиналом.",
      "Со сроком до 25.08.2031: в листе приёмки 400 шт., в упаковочном листе 410 шт.",
      "В упаковочном листе есть партия до 30.09.2031, а в листе приёмки её нет.",
    ]);
  });

  it("leaves the batch number empty when the packing list does not say it for sure", () => {
    const sheet = source("receipt", [lot(400, "2031-08-25")]);
    const two = fill([item("i1", 400)], [sheet, source("packing", [lot(200, "2031-08-25", { lot: "L1" }), lot(200, "2031-08-25", { lot: "L2" })])]);
    assert.deepEqual(rows(two, "i1"), [["400", "400", "", "2031-08-25"]]);
    assert.deepEqual(two.notes.get("i1"), ["В упаковочном листе несколько партий до 25.08.2031: L1, L2. Выберите номер по коробкам."]);
    const other = fill([item("i1", 400)], [sheet, source("packing", [lot(400, "2031-09-30", { lot: "L1" })])]);
    assert.equal(rows(other, "i1")[0][2], "");
    assert.match(other.notes.get("i1")![0], /^Срока 25\.08\.2031 нет в упаковочном листе \(там: 30\.09\.2031\)/u);
    const none = fill([item("i1", 400)], [sheet]);
    assert.equal(rows(none, "i1")[0][2], "");
    assert.match(none.general[0], /упаковочный лист этой машины ещё не прочитан/u);
  });

  it("joins two lines of one batch in an item: the database takes a batch once", () => {
    const result = fill([item("i1", 400)], [source("receipt", [lot(100, "2031-08-25"), lot(300, "2031-08-25", { fact: 290 })]), source("packing", [lot(400, "2031-08-25", { lot: "L1" })])]);
    assert.deepEqual(rows(result, "i1"), [["400", "390", "L1", "2031-08-25"]]);
  });

  it("uses the packing list alone when there is no sheet, one way only", () => {
    const list = source("packing", [lot(400, "2031-08-25", { lot: "L1" }), lot(200, "2031-09-20", { lot: "L2" })]);
    assert.deepEqual(rows(fill([item("i1", 600)], [list]), "i1"), [["400", "400", "L1", "2031-08-25"], ["200", "200", "L2", "2031-09-20"]]);
    const split = fill([item("a", 500), item("c", 100)], [list]);
    assert.equal(split.rows.size, 0, "a batch divided between orders is not guessed");
    assert.match(split.notes.get("a")![0], /^Партии по упаковочному листу: партия L1 — 400 шт\. до 25\.08\.2031; партия L2/u);
    const single = fill([item("a", 500), item("c", 100)], [source("packing", [lot(600, "2031-08-25", { lot: "L1" })])]);
    assert.deepEqual([rows(single, "a"), rows(single, "c")], [[["500", "500", "L1", "2031-08-25"]], [["100", "100", "L1", "2031-08-25"]]]);
  });

  it("does not take the documents of another truck; a list of no truck only looks batches up", () => {
    const sheet = source("receipt", [lot(400, "2031-08-25")]);
    const foreign = fill([item("i1", 400)], [source("receipt", [lot(400, "2031-08-25")], { transportId: "t2" }), source("packing", [lot(400, "2031-08-25", { lot: "L1" })], { transportId: "t2" })]);
    assert.deepEqual([foreign.rows.size, foreign.sources.length, foreign.general.length], [0, 0, 0]);
    // The list names no truck and holds a batch of the other one: this truck's batch is found, the rest is not a difference.
    const unbound = source("packing", [lot(400, "2031-08-25", { lot: "L1" }), lot(900, "2031-12-31", { lot: "L9" })], { transportId: null });
    const found = fill([item("i1", 400)], [sheet, unbound]);
    assert.deepEqual(rows(found, "i1"), [["400", "400", "L1", "2031-08-25"]]);
    assert.deepEqual([...found.notes], []);
    const alone = fill([item("i1", 400)], [unbound]);
    assert.equal(alone.rows.size, 0, "without a sheet such a list does not say what this truck carries");
    // A sheet of no truck: with several trucks the employee is asked to name it, with one it is this truck's.
    const loose = { ...sheet, transportId: null };
    assert.match(fill([item("i1", 400)], [loose]).general[0], /не привязан к машине/u);
    assert.deepEqual(rows(fill([item("i1", 400)], [loose], ["t1"]), "i1"), [["400", "400", "", "2031-08-25"]]);
  });

  it("counts a copy of the sheet once, names goods the truck does not have and items the sheet does not", () => {
    const sheet = source("receipt", [lot(400, "2031-08-25"), lot(10, "2031-08-25", { sku: "999999", name: "Synthetic stranger" })]);
    const result = fill([item("i1", 400), item("i2", 50, { productId: "p2", sku: "100002", codes: [] })], [sheet, { ...sheet, documentId: "copy" }]);
    assert.deepEqual(rows(result, "i1"), [["400", "400", "", "2031-08-25"]]);
    assert.deepEqual(result.notes.get("i2"), ["В листе приёмки этой позиции нет: проверьте, пришла ли она."]);
    assert.deepEqual(result.general.filter(text => text.includes("999999")), ["В листе приёмки есть товар, которого нет в машине: 999999 · Synthetic stranger, 10 шт."]);
  });

  it("finds the product by its barcode and counts boxes for an item kept in boxes", () => {
    const boxes = fill([item("i1", 20, { uom: "box" })], [source("receipt", [lot(400, "2031-08-25", { sku: "", ean: "4600000000017", fact: 380 })])]);
    assert.deepEqual(rows(boxes, "i1"), [["20", "19", "", "2031-08-25"]]);
    assert.equal(fill([item("i1", 2, { uom: "pallet" })], [source("receipt", [lot(400, "2031-08-25")])]).rows.size, 0, "a sheet in pieces says nothing about an item in pallets");
  });

  it("reads only the current version of a document that is not archived, rejected or unread", () => {
    const reading = (extra: Partial<PrefillReading> = {}): PrefillReading => ({ document_id: "d", document_version_id: "v2", shipment_transport_id: "t1", status: "extracted",
      receiving_lots: { kind: "receipt", items: [lot(400, "2031-08-25")], warnings: [] },
      document: { title: "Приход", document_date: "2031-01-31", archived_at: null, status: "uploaded", versions: [{ id: "v1", is_current: false }, { id: "v2", is_current: true }] }, ...extra });
    assert.deepEqual(prefillSources([reading()]).map(found => [found.documentId, found.kind, found.confirmed, found.date]), [["d", "receipt", false, "2031-01-31"]]);
    const document = reading().document as Exclude<PrefillReading["document"], unknown[] | null>;
    assert.deepEqual(prefillSources([reading({ document_version_id: "v1" }), reading({ status: "failed" }), reading({ receiving_lots: null }), reading({ receiving_lots: { kind: "receipt" } }),
      reading({ document: null }), reading({ document: { ...document, archived_at: "2031-02-01" } }), reading({ document: { ...document, status: "rejected" } })]), []);
  });
});
