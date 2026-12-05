// A shipment opened from the list of shipments shows its card in a panel on the right over the list (owner decision of
// 05.12.2026): src/app/shipments/@panel/(.)[id]/page.tsx and src/components/shipments/shipment-side-panel.tsx.

const SHIPMENT_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// The page a panel opens over: the list of shipments. Its filters are not part of the address Next sends.
export const SHIPMENT_LIST_PATH = "/shipments";

// Next intercepts every client-side move to /shipments/<segment> made from any page under /shipments, and tells the
// intercepted page where the move came from only in the Next-Url header (the path, without the query): the list when
// the panel opens from it and for an action's redirect inside the panel, the card's own path for another tab inside the
// panel, and also for a tab of the full card whose link was not prefetched yet. The panel marks its own moves with a
// cookie (panelCookie), since Next hides its router state from the server. A shipment opened from the list, or moved
// inside its open panel, stays in the panel; everything else, such as another shipment linked from a full card, the way
// back from a sub-page, /shipments/prepare or /shipments/from-drive, loads the full page (Next 16.4.6, 05.12.2026).
export function opensInPanel(segment: string, nextUrl: string | null, panelCookieValue: string | null) {
  if (!SHIPMENT_ID.test(segment) || !nextUrl) return false;
  const from = nextUrl.split(/[?#]/)[0].replace(/\/+$/, "").toLowerCase();
  if (from === SHIPMENT_LIST_PATH) return true;
  return from === `${SHIPMENT_LIST_PATH}/${segment.toLowerCase()}` && panelCookieValue?.toLowerCase() === segment.toLowerCase();
}

// The shipment whose panel is moving to another of its tabs: set just before the move, cleared when the panel closes or
// the page is left, and in any case gone after 30 seconds. Only a shipment id, read to choose between the panel and the
// full page.
export const PANEL_COOKIE = "nexus-shipment-panel";
export function panelCookie(id: string | null, secure: boolean) {
  const value = id && SHIPMENT_ID.test(id) ? id.toLowerCase() : "";
  return `${PANEL_COOKIE}=${value}; Path=/shipments; Max-Age=${value ? 30 : 0}; SameSite=Lax${secure ? "; Secure" : ""}`;
}

// A click on a link inside the panel: null when the browser handles it (another site, a file from /api, an anchor on the
// same card), the address otherwise, whether it stays on the same card (another tab of it: the panel stays one entry in
// history), and whether it is the address already shown: a move there from inside the panel empties the list under it
// (Next 16.4.6), so the panel stays as it is.
export function panelLinkTarget(href: string, current: string) {
  let url: URL, here: URL;
  try {
    url = new URL(href, current);
    here = new URL(current);
  } catch {
    return null;
  }
  if (url.origin !== here.origin || !/^https?:$/.test(url.protocol) || url.pathname.startsWith("/api/")) return null;
  if (url.hash && url.pathname === here.pathname && url.search === here.search) return null;
  return { href: url.pathname + url.search + url.hash, sameCard: url.pathname === here.pathname,
    current: url.pathname === here.pathname && url.search === here.search };
}
