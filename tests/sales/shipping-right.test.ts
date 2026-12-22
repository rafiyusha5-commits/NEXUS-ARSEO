import assert from "node:assert/strict";
import { test } from "node:test";
import { canShipOrder } from "../../src/lib/sales/shipping-right.ts";

const ships = (...codes: string[]) => canShipOrder(code => codes.includes(code));

test("the shipment is offered with its own right and stock movement, not with either alone", () => {
  assert.equal(ships("sales.fulfill", "inventory.move"), true, "logistics, without the right to change orders");
  assert.equal(ships("sales.fulfill"), false);
  assert.equal(ships("inventory.move"), false, "a picker does not post the shipment");
  assert.equal(ships(), false);
});

test("before the migration is applied the button stays with those who had it", () => {
  assert.equal(ships("sales.manage", "inventory.move"), true);
  assert.equal(ships("sales.manage"), false, "the commercial director has no stock movement");
});
