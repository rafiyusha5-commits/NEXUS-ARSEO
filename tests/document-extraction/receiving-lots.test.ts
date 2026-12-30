import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { isReceivingLots, parseDespatchLots, receivingLots, type ReceivingLot } from "../../src/lib/document-extraction/receiving-lots.ts";
import { hasReviewTables, reviewDefinitions } from "../../src/lib/document-extraction/review-definitions.ts";
import { extractionNeedsReview, extractShipmentFields } from "../../src/lib/document-extraction/rules.ts";

// Synthetic articles, batches and orders only.
const lot = (extra: Partial<ReceivingLot> = {}): ReceivingLot => ({ sku: "100001", ean: "", name: "Synthetic bar", order: "", quantity: 20, boxes: 2, pallets: null, lot: "", manufactured: null,
  expiry: "2031-01-31", fact: null, remark: "", certain: true, ...extra });
const despatch = `DESPATCH NOTE/ ORDER NR: WZ 12/01/2030EX
1 123456 1234567890123 Synthetic candy 100g 2 (20 ) 2.000 01.01.2031 31010155
Recipient SKU: synthetic
1 123456 1234567890123 Synthetic candy 100g 3 (30 ) 3.000 02.01.2031 LOT-2
Total: 5 (50 ) 5.000`;

describe("batches of a despatch note with a text layer", () => {
  it("are read with their number, expiry and pieces and stored next to the packing evidence", () => {
    const lots = parseDespatchLots(despatch)!;
    assert.deepEqual(lots.items.map(item => [item.sku, item.ean, item.quantity, item.boxes, item.expiry, item.lot]),
      [["123456", "1234567890123", 20, 2, "2031-01-01", "31010155"], ["123456", "1234567890123", 30, 3, "2031-01-02", "LOT-2"]]);
    assert.deepEqual([lots.kind, lots.warnings], ["packing", []]);
    const { data } = extractShipmentFields(despatch, { hintedKind: "specification" });
    assert.deepEqual(data.receiving_lots, lots);
    assert.ok(data.packing_evidence, "the evidence for the customs comparison stays");
  });
  it("are not read in part: a line without an expiry, a wrong date or another document give none", () => {
    assert.equal(parseDespatchLots(despatch.replace("02.01.2031 LOT-2", "LOT-2")), null);
    assert.equal(parseDespatchLots(despatch.replace("02.01.2031", "31.02.2031")), null);
    assert.equal(parseDespatchLots(despatch.replace("DESPATCH NOTE", "INVOICE")), null);
    assert.equal(parseDespatchLots("DESPATCH NOTE WZ 1"), null);
    assert.deepEqual(parseDespatchLots(despatch.replace("Total: 5 (50 )", "Total: 5 (55 )"))!.warnings, ["Сумма строк 50 не сходится с итогом документа 55: сверьте строки с оригиналом."]);
  });
});

describe("lines of a receiving sheet", () => {
  it("a column of printed zeros is not a fact; one written number makes the others facts too", () => {
    assert.deepEqual(receivingLots("receipt", [lot({ fact: 0 }), lot({ fact: 0 })], null).items.map(item => item.fact), [null, null]);
    assert.deepEqual(receivingLots("receipt", [lot({ fact: 18 }), lot({ fact: 0 }), lot()], null).items.map(item => item.fact), [18, 0, null]);
    assert.deepEqual(receivingLots("packing", [lot({ fact: 18 })], null).items.map(item => item.fact), [null], "a supplier's document has no fact");
  });
  it("doubtful lines and a wrong sum send the reading to the employee's check", () => {
    const doubtful = receivingLots("receipt", [lot(), lot({ certain: false })], 50);
    assert.deepEqual(doubtful.warnings, ["Плохо читаются строки: 2. Сверьте их с оригиналом.", "Сумма строк 40 не сходится с итогом документа 50: сверьте строки с оригиналом."]);
    assert.equal(extractionNeedsReview({ receiving_lots: doubtful }), true);
    assert.equal(extractionNeedsReview({ receiving_lots: receivingLots("receipt", [lot()], 20) }), false);
  });
  it("stored data of another shape is refused", () => {
    assert.equal(isReceivingLots(receivingLots("receipt", [lot()], null)), true);
    for (const broken of [null, {}, { kind: "receipt", items: [{}], warnings: [] }, { kind: "other", items: [], warnings: [] },
      { kind: "receipt", items: [lot({ expiry: "2031-02-31" })], warnings: [] }, { kind: "receipt", items: [lot({ quantity: -1 })], warnings: [] }]) assert.equal(isReceivingLots(broken), false);
  });
  it("the sheet shows its lines and one requisite to confirm; a packing list keeps its own fields", () => {
    const sheet = { source_kind: "other", extracted_data: { receiving_lots: receivingLots("receipt", [lot()], null) }, confirmed_data: {} };
    assert.deepEqual(reviewDefinitions(sheet).map(field => field.key), ["pallet_count"]);
    assert.equal(hasReviewTables(sheet.extracted_data), true);
    assert.deepEqual(reviewDefinitions({ ...sheet, extracted_data: {} }), []);
  });
});
