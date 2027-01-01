import assert from "node:assert/strict";
import { test } from "node:test";
import { sheetPallets, truckCargo, withPayees, type SheetReading } from "../../src/lib/shipments/truck-card.ts";
import type { ShipmentLoadLine } from "../../src/lib/shipments/load-summary.ts";

const lots = (kind: "receipt" | "packing") => ({ kind, warnings: [], items: [] });
const reading = (truck: string | null, pallets: unknown, more: Partial<SheetReading> = {}): SheetReading => ({ document_version_id: "v1", shipment_transport_id: truck, pallets, receiving_lots: lots("receipt"),
  document: { archived_at: null, status: "approved", versions: [{ id: "v1", is_current: true }] }, ...more });
const line = (pieces: number, pallets: number | null, boxedGrossWeightKg: number | null): ShipmentLoadLine => ({ itemId: "i", productId: "p", transportId: "t1", quantity: pieces, uom: "piece", pieces, boxes: pieces / 10, pallets,
  netWeightKg: null, grossWeightKg: null, boxedGrossWeightKg, grossWithPalletsKg: null, warnings: [] });

test("the pallets of a truck come from its confirmed receiving sheet", () => {
  assert.deepEqual([...sheetPallets([reading("t1", 43), reading("t2", "50"), reading("t2", 50)])], [["t1", 43], ["t2", 50]], "a copy of a sheet says the same");
  assert.deepEqual([...sheetPallets([reading("t1", 43), reading("t1", 40)])], [], "two different numbers: none is chosen");
});

test("what is no count of the warehouse is not taken", () => {
  const document = { archived_at: null, status: "approved", versions: [{ id: "v1", is_current: true }] };
  assert.equal(sheetPallets([reading(null, 43), reading("t1", null), reading("t1", 42.5), reading("t1", 0), reading("t1", "нет"),
    reading("t1", 43, { receiving_lots: lots("packing") }), reading("t1", 43, { receiving_lots: null }), reading("t1", 43, { document: null }),
    reading("t1", 43, { document: { ...document, archived_at: "2026-12-30" } }), reading("t1", 43, { document: { ...document, status: "rejected" } }),
    reading("t1", 43, { document_version_id: "v0" })]).size, 0);
});

test("the counted pallets give the weight the packaging could not", () => {
  const lines = [line(1000, 20.25, 400), line(500, 21.28, 200)];
  assert.deepEqual(truckCargo(lines, 43, 25), { items: 2, pieces: 1500, boxes: 150, boxedKg: 600, pallets: 43, counted: true, grossKg: 1675 });
  const packed = truckCargo(lines, undefined, 25);
  assert.deepEqual([packed.pallets, packed.counted, packed.grossKg], [41.53, false, null], "a fraction is not rounded");
  assert.equal(truckCargo([line(1000, 2, 400)], undefined, 25).grossKg, 450, "whole pallets of the packaging are enough");
  assert.equal(truckCargo(lines, 43, null).grossKg, null, "no weight of an empty pallet");
  assert.equal(truckCargo([line(1000, 2, null)], 2, 25).grossKg, null, "no weight of the boxes");
  assert.deepEqual([truckCargo([], 43, 25).items, truckCargo([], 43, 25).grossKg], [0, null]);
});

test("«Кому платим» is shown only when the database has the field", () => {
  assert.deepEqual(withPayees([{ id: "t1" }, { id: "t2" }], [{ id: "t1", freight_payee: "ТОО «Тест»" }, { id: "t2", freight_payee: null }]), [{ id: "t1", freight_payee: "ТОО «Тест»" }, { id: "t2", freight_payee: null }]);
  assert.equal(withPayees([{ id: "t1" }], null)[0].freight_payee, undefined);
});
