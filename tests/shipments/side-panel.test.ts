import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { opensInPanel, panelLinkTarget } from "../../src/lib/shipments/side-panel.ts";

// The shipment card opened from the list in a panel on the right (owner decision of 05.12.2026).
const id = "eb300000-0000-4000-8000-000000000001";
const read = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");

describe("shipment card in a panel", () => {
  it("opens in the panel only a shipment opened from the list", () => {
    assert.equal(opensInPanel(id, "/shipments"), true);
    assert.equal(opensInPanel(id.toUpperCase(), "/shipments/"), true);
    assert.equal(opensInPanel(id, "/shipments?status=in_transit"), true, "the list with a filter");
    // Next brings here every move to /shipments/<segment> from under /shipments: these load the full page.
    assert.equal(opensInPanel(id, `/shipments/${id}`), false, "another shipment linked from a full card");
    assert.equal(opensInPanel(id, `/shipments/${id}/reconcile`), false, "back from a sub-page");
    assert.equal(opensInPanel(id, "/shipments/prepare"), false);
    assert.equal(opensInPanel("prepare", "/shipments"), false, "a page of its own next to the cards");
    assert.equal(opensInPanel("from-drive", "/shipments"), false);
    assert.equal(opensInPanel(id, null), false);
    assert.equal(opensInPanel(id, "/shipments-old"), false);
  });

  it("keeps tabs of the same card in the panel and leaves other sites and anchors to the browser", () => {
    const here = `https://nexus.example/shipments/${id}?tab=main`;
    assert.deepEqual(panelLinkTarget("?tab=items", here), { href: `/shipments/${id}?tab=items`, sameCard: true });
    assert.deepEqual(panelLinkTarget(`/shipments/${id}?tab=documents&success=1`, here), { href: `/shipments/${id}?tab=documents&success=1`, sameCard: true });
    assert.deepEqual(panelLinkTarget(`/shipments/${id}/reconcile`, here), { href: `/shipments/${id}/reconcile`, sameCard: false });
    assert.deepEqual(panelLinkTarget("/documents/1", here), { href: "/documents/1", sameCard: false });
    assert.equal(panelLinkTarget("#stages", here), null);
    assert.equal(panelLinkTarget(`/api/shipments/${id}/sources/1/file`, here), null, "a file opens as before");
    assert.equal(panelLinkTarget("https://drive.google.com/drive/folders/x", here), null);
    assert.equal(panelLinkTarget("mailto:office@example.com", here), null);
    assert.equal(panelLinkTarget("http://[bad", here), null);
  });

  it("has a page for the slot wherever it must stay empty", () => {
    // Without them the panel stays open on client-side moves to the list or to a sub-page, or a reload gives 404.
    for (const file of ["default.tsx", "page.tsx", "[...catchAll]/page.tsx"]) {
      const path = `src/app/shipments/@panel/${file}`;
      assert.ok(existsSync(new URL(`../../${path}`, import.meta.url)), path);
      assert.match(read(path), /return null;/, path);
    }
    // The pages' slot needs a default where only the panel's catch-all matches (the route handler of the report export):
    // without it the webpack build stops with IncompatibleParallelRouteSlotsError.
    assert.match(read("src/app/shipments/default.tsx"), /notFound\(\);/);
    const panel = read("src/app/shipments/@panel/(.)[id]/page.tsx");
    assert.match(panel, /opensInPanel\(id, \(await headers\(\)\)\.get\("next-url"\)\)/);
    assert.match(panel, /<ShipmentView \{\.\.\.props\} embedded \/>/);
    assert.match(read("src/app/shipments/layout.tsx"), /<div className="shipments-page">\{children\}<\/div>\{panel\}/);
    assert.match(read("src/app/shipments/[id]/page.tsx"), /<ShipmentView \{\.\.\.props\} \/>/);
    assert.match(read("src/app/shipments/page.tsx"), /<RememberShipmentList\/>/);
  });
});
