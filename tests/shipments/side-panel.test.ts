import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { opensInPanel, panelCookie, panelLinkTarget } from "../../src/lib/shipments/side-panel.ts";

// The shipment card opened from the list in a panel on the right (owner decision of 05.12.2026).
const id = "eb300000-0000-4000-8000-000000000001";
const read = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");

describe("shipment card in a panel", () => {
  it("opens in the panel a shipment opened from the list, and keeps it there for moves inside the open panel", () => {
    assert.equal(opensInPanel(id, "/shipments", null), true);
    assert.equal(opensInPanel(id.toUpperCase(), "/shipments/", null), true);
    assert.equal(opensInPanel(id, "/shipments?status=in_transit", null), true, "the list with a filter");
    // Another tab inside the panel: Next sends the card's own path, the panel marks the move with its cookie.
    assert.equal(opensInPanel(id, `/shipments/${id}`, id), true, "a tab inside the panel");
    assert.equal(opensInPanel(id.toUpperCase(), `/shipments/${id}`, id), true);
    // The same path without the cookie is a tab of the full card whose link was not prefetched yet: the full page.
    assert.equal(opensInPanel(id, `/shipments/${id}`, null), false, "a tab of the full card");
    assert.equal(opensInPanel(id, `/shipments/${id}`, "eb300000-0000-4000-8000-000000000002"), false, "the panel of another shipment");
    // Next brings here every move to /shipments/<segment> from under /shipments: these load the full page.
    assert.equal(opensInPanel(id, "/shipments/eb300000-0000-4000-8000-000000000002", id), false, "another shipment linked from a full card");
    assert.equal(opensInPanel(id, `/shipments/${id}/reconcile`, id), false, "back from a sub-page");
    assert.equal(opensInPanel(id, "/shipments/prepare", null), false);
    assert.equal(opensInPanel("prepare", "/shipments", null), false, "a page of its own next to the cards");
    assert.equal(opensInPanel("from-drive", "/shipments", null), false);
    assert.equal(opensInPanel(id, null, id), false);
    assert.equal(opensInPanel(id, "/shipments-old", null), false);
  });

  it("marks the panel's own moves with a cookie that holds only a shipment id, cleared when the panel closes", () => {
    assert.equal(panelCookie(id.toUpperCase(), true), `nexus-shipment-panel=${id}; Path=/shipments; Max-Age=30; SameSite=Lax; Secure`);
    assert.equal(panelCookie(null, false), "nexus-shipment-panel=; Path=/shipments; Max-Age=0; SameSite=Lax");
    assert.equal(panelCookie("x; Domain=evil", false), "nexus-shipment-panel=; Path=/shipments; Max-Age=0; SameSite=Lax");
  });

  it("keeps tabs of the same card in the panel and leaves other sites and anchors to the browser", () => {
    const here = `https://nexus.example/shipments/${id}?tab=main`;
    assert.deepEqual(panelLinkTarget("?tab=items", here), { href: `/shipments/${id}?tab=items`, sameCard: true, current: false });
    assert.deepEqual(panelLinkTarget(`/shipments/${id}?tab=documents&success=1`, here), { href: `/shipments/${id}?tab=documents&success=1`, sameCard: true, current: false });
    assert.deepEqual(panelLinkTarget(`/shipments/${id}/reconcile`, here), { href: `/shipments/${id}/reconcile`, sameCard: false, current: false });
    assert.deepEqual(panelLinkTarget("/documents/1", here), { href: "/documents/1", sameCard: false, current: false });
    // The tab already open: a move to the same address from inside the panel would empty the list under it.
    assert.deepEqual(panelLinkTarget("?tab=main", here), { href: `/shipments/${id}?tab=main`, sameCard: true, current: true });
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
    assert.match(panel, /\(await headers\(\)\)\.get\("next-url"\)/);
    assert.match(panel, /\(await cookies\(\)\)\.get\(PANEL_COOKIE\)/);
    assert.match(panel, /if \(!opensInPanel\(id, from, panel\)\) return <OpenFullPage \/>;/);
    assert.match(panel, /<ShipmentView \{\.\.\.props\} embedded \/>/);
    assert.match(read("src/app/shipments/layout.tsx"), /<div className="shipments-page">\{children\}<\/div>\{panel\}/);
    assert.match(read("src/app/shipments/[id]/page.tsx"), /<ShipmentView \{\.\.\.props\} \/>/);
    assert.match(read("src/app/shipments/page.tsx"), /<RememberShipmentList\/>/);
    // Links to the same card are not prefetched in the panel: a prefetched one opens with the old content (Next 16.4.6).
    const view = read("src/app/shipments/[id]/shipment-view.tsx");
    assert.match(view, /<OperationTabs [^>]*prefetch=\{embedded\?false:undefined\}/);
    assert.match(view, /<ShipmentDocumentReadiness [^>]*prefetch=\{embedded\?false:undefined\}/);
    assert.match(read("src/components/operation-tabs.tsx"), /href=\{`\?tab=\$\{tab\.id\}`\}\s+prefetch=\{prefetch\}/);
    assert.match(read("src/components/documents/shipment-document-readiness.tsx"), /\?tab=\$\{item\.tab\}`\} prefetch=\{prefetch\}>/);
  });
});
