import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { shipmentSearch } from "../../src/lib/shipments/search.ts";

describe("shipments search text", () => {
  it("keeps numbers and project codes", () => {
    assert.equal(shipmentSearch("IMP-2026-0041"), "IMP-2026-0041");
    assert.equal(shipmentSearch(" ab-12 "), "ab-12");
    assert.equal(shipmentSearch("NAR-2026-0041"), "NAR-2026-0041");
    assert.equal(shipmentSearch("AB-12 Brand"), "AB-12 Brand");
  });

  it("drops what would change the filter", () => {
    assert.equal(shipmentSearch("AB-12,status.eq.closed"), "AB-12status.eq.closed");
    assert.equal(shipmentSearch("a%b*c(d)"), "abcd");
    assert.equal(shipmentSearch(null), "");
    assert.equal(shipmentSearch("x".repeat(60)).length, 40);
  });
});
