import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { batchShelfLife, byProductCard, shelfLifeText } from "../../src/lib/shelf-life/percent.ts";

const source = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");

describe("remaining shelf life of a stock row", () => {
  it("shows the percent, and a dash when neither the batch nor the product card gives the term", () => {
    assert.equal(shelfLifeText({ shelf_life_percent: 84.5, manufacture_date: "2026-10-08" }), "84.5%");
    assert.equal(shelfLifeText({ shelf_life_percent: "0.0", manufacture_date: null }), "0.0%", "zero is a number, not a dash");
    assert.equal(shelfLifeText({ shelf_life_percent: null, manufacture_date: null }), "—");
  });

  it("marks only a percent that rests on the product card", () => {
    assert.equal(byProductCard({ shelf_life_percent: 75.7, manufacture_date: null }), true);
    assert.equal(byProductCard({ shelf_life_percent: 0, manufacture_date: null }), true);
    assert.equal(byProductCard({ shelf_life_percent: 84.5, manufacture_date: "2026-10-08" }), false);
    assert.equal(byProductCard({ shelf_life_percent: null, manufacture_date: null }), false);
  });

  it("gives the card of a batch the number of the stock view, rounded once", () => {
    const batch = { expiry_date: "2027-10-10", manufacture_date: null };
    assert.equal(batchShelfLife(batch, 230, 171).shelf_life_percent, 74.3, "74.3478 is 74.3: by way of 74.35 it would become 74.4");
    assert.equal(batchShelfLife({ ...batch, manufacture_date: "2026-09-05" }, 230, 200).shelf_life_percent, 50, "the production date goes first: 200 of 400 days");
    assert.equal(batchShelfLife(batch, null, 171).shelf_life_percent, null, "no term at all");
    assert.equal(batchShelfLife(batch, 200, 260).shelf_life_percent, 100);
    assert.equal(batchShelfLife(batch, 200, -3).shelf_life_percent, 0, "expired is zero, not negative");
  });

  // Without the date in the request every percent would be marked as taken from the product card.
  it("screens that show the percent ask for the production date", () => {
    for (const path of ["src/app/inventory/page.tsx", "src/app/commercial-programs/page.tsx"]) {
      const request = source(path).match(/from\("inventory_fifo_status"\)\.select\("([^"]+)"/)?.[1].split(",") ?? [];
      assert.ok(request.includes("shelf_life_percent") && request.includes("manufacture_date"), path);
    }
  });
});
