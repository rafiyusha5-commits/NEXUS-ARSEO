import assert from "node:assert/strict";
import { test } from "node:test";
import { otherPlaceKinds } from "../../src/lib/documents/elsewhere.ts";

test("deleting from the list of a shipment names what else the document belongs to", () => {
  const link = (entity_type: string, entity_id: string) => ({ entity_type, entity_id });
  assert.deepEqual(otherPlaceKinds([link("shipment", "own"), link("shipment_transport", "truck-1")], "own", ["truck-1", "truck-2"]), [], "the shipment itself and its vehicles are not another place");
  assert.deepEqual(otherPlaceKinds([link("shipment", "own"), link("shipment", "b"), link("shipment_transport", "truck-of-b"), link("supplier", "s"), link("future_kind", "x")], "own", ["truck-1"]),
    ["другая поставка", "поставщик", "другой раздел"]);
  assert.deepEqual(otherPlaceKinds([], "own", []), []);
});
