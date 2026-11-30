import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { otherExpiries, regradeSummary, type BatchRegrades, type Regrade } from "../../src/lib/inventory/expiry-regrade.ts";

const regrade = (over: Partial<Regrade>): Regrade => ({ id: "r", number: "ПСР-000001", status: "posted", quantity: "120", uom: "piece", from_batch_id: "a",
  from_expiry: "2027-11-30", to_batch_id: "b", to_expiry: "2027-05-31", new_batch: true, warehouse: "ALM", location: "A-01", reason: "Пересорт",
  created_by: null, created_at: "2026-11-28T10:00:00Z", cancelled_at: null, cancel_reason: null, direction: "out", ...over });

// The folded «Пересорт по сроку» of the batch card says what is inside; the other expiries are said above, never folded.
describe("regrade summary", () => {
  it("counts, names the last one and the cancelled", () => {
    const data: BatchRegrades = { can_regrade: true, regrades: [regrade({}), regrade({ id: "r0", status: "cancelled", created_at: "2026-11-27T10:00:00Z", quantity: "5" })] };
    assert.equal(regradeSummary(data), "2 операции · последняя 28.11 — 120 шт. в партию до 31.05.2027 · отменено 1");
    assert.equal(regradeSummary({ can_regrade: false, regrades: [regrade({ direction: "in", from_expiry: "2027-11-30", quantity: "1" })] }),
      "1 операция · последняя 28.11 — 1 шт. из партии до 30.11.2027");
    assert.match(regradeSummary({ can_regrade: true, regrades: Array.from({ length: 5 }, () => regrade({})) }), /^5 операций · /);
    assert.match(regradeSummary({ can_regrade: true, regrades: Array.from({ length: 12 }, () => regrade({})) }), /^12 операций · /);
    assert.match(regradeSummary({ can_regrade: true, regrades: Array.from({ length: 22 }, () => regrade({})) }), /^22 операции · /);
    assert.equal(regradeSummary({ can_regrade: true, regrades: [] }), "операций не было · часть с другим сроком можно перенести здесь");
    assert.equal(regradeSummary({ can_regrade: false, regrades: [] }), "операций не было");
  });

  it("names the other expiries of the same number only for regrades that stand", () => {
    assert.deepEqual(otherExpiries({ can_regrade: true, regrades: [regrade({}), regrade({ to_expiry: "2027-03-31" }), regrade({ to_expiry: "2026-12-31", status: "cancelled" }),
      regrade({ direction: "in", from_expiry: "2027-05-31" })] }), ["31.03.2027", "31.05.2027"]);
    assert.deepEqual(otherExpiries(null), []);
  });
});
