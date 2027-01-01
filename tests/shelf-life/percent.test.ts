import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { byProductCard, shelfLifeText } from "../../src/lib/shelf-life/percent.ts";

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

  // Without the date in the request every percent would be marked as taken from the product card.
  it("screens that show the percent ask for the production date", () => {
    for (const path of ["src/app/inventory/page.tsx", "src/app/commercial-programs/page.tsx"]) {
      const request = source(path).match(/from\("inventory_fifo_status"\)\.select\("([^"]+)"/)?.[1].split(",") ?? [];
      assert.ok(request.includes("shelf_life_percent") && request.includes("manufacture_date"), path);
    }
  });
});
