import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { DASHBOARD_TILES, type DashboardTileKey } from "../../src/lib/dashboard/executive.ts";
import { arrangeTiles, DEFAULT_LAYOUT, isDefaultLayout, layoutCookie, moveTile, parseLayout, serializeLayout, toggleTile } from "../../src/lib/dashboard/layout.ts";

// The dashboard as a person arranged it on this device (design step 3).
describe("dashboard layout", () => {
  it("reads only known tiles, once each; a tile the cookie does not name keeps its default place", () => {
    assert.deepEqual(parseLayout(undefined), DEFAULT_LAYOUT);
    assert.deepEqual(parseLayout("cash|-revenue|cash|bogus|<script>|receivables"), {
      order: ["cash", "shelf_life", "shipments", "decisions", "revenue", "receivables", "customers", "payables"], hidden: ["revenue"] });
    assert.deepEqual(parseLayout("decisions|-shipments").order, ["revenue", "receivables", "customers", "payables", "cash", "shelf_life", "decisions", "shipments"],
      "a tile not named goes right after the named tile that comes before it by default, or first");
    // A layout saved before the tile of customers who stopped ordering (202612071400): the new tile comes after the debts.
    assert.deepEqual(parseLayout("cash|-revenue|receivables|payables|shelf_life|shipments|decisions"), {
      order: ["cash", "revenue", "receivables", "customers", "payables", "shelf_life", "shipments", "decisions"], hidden: ["revenue"] });
    assert.equal(parseLayout("cash|".repeat(100)).order.length, DASHBOARD_TILES.length);
  });

  it("writes nothing for the default, and a hidden tile with a minus", () => {
    assert.equal(serializeLayout(DEFAULT_LAYOUT), "");
    assert.ok(isDefaultLayout(parseLayout("revenue|receivables")));
    const layout = toggleTile(moveTile(DEFAULT_LAYOUT, "cash", -1), "revenue");
    assert.equal(serializeLayout(layout), "-revenue|receivables|customers|cash|payables|shelf_life|shipments|decisions");
    assert.deepEqual(parseLayout(serializeLayout(layout)), layout);
    assert.equal(serializeLayout(toggleTile(layout, "revenue")), "revenue|receivables|customers|cash|payables|shelf_life|shipments|decisions");
  });

  it("moves a tile past the next tile this person has; the first does not go up, the last not down", () => {
    const present: DashboardTileKey[] = ["revenue", "cash", "decisions"];
    assert.deepEqual(moveTile(DEFAULT_LAYOUT, "cash", -1, present).order, ["cash", "receivables", "customers", "payables", "revenue", "shelf_life", "shipments", "decisions"]);
    assert.deepEqual(moveTile(DEFAULT_LAYOUT, "cash", 1, present).order, ["revenue", "receivables", "customers", "payables", "decisions", "shelf_life", "shipments", "cash"]);
    assert.equal(moveTile(DEFAULT_LAYOUT, "revenue", -1), DEFAULT_LAYOUT);
    assert.equal(moveTile(DEFAULT_LAYOUT, "decisions", 1), DEFAULT_LAYOUT);
  });

  it("arranges the tiles of the page in that order, the hidden ones apart", () => {
    const tiles = [{ tile: "revenue" as const }, { tile: "cash" as const }, { tile: "decisions" as const }];
    const { shown, hidden } = arrangeTiles(tiles, parseLayout("decisions|cash|-revenue"));
    assert.deepEqual(shown.map(tile => tile.tile), ["decisions", "cash"]);
    assert.deepEqual(hidden.map(tile => tile.tile), ["revenue"]);
  });

  it("keeps the arrangement a year on this site only; the default removes the cookie", () => {
    assert.equal(layoutCookie(parseLayout("-cash"), true), "nexus-dashboard=revenue|receivables|customers|payables|-cash|shelf_life|shipments|decisions; Path=/; Max-Age=31536000; SameSite=Lax; Secure");
    assert.equal(layoutCookie(DEFAULT_LAYOUT, false), "nexus-dashboard=; Path=/; Max-Age=0; SameSite=Lax");
  });
});
