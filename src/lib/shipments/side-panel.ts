// A shipment opened from the list of shipments shows its card in a panel on the right over the list (owner decision of
// 05.12.2026): src/app/shipments/@panel/(.)[id]/page.tsx and src/components/shipments/shipment-side-panel.tsx.

const SHIPMENT_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// The page a panel opens over: the list of shipments. Its filters are not part of the address Next sends.
export const SHIPMENT_LIST_PATH = "/shipments";

// Next intercepts every client-side move to /shipments/<segment> made from any page under /shipments, and tells the
// intercepted page where the move came from only in the Next-Url header (the path, without the query). The panel is for
// a shipment opened from the list; everything else, such as another shipment linked from a full card, the way back from
// a sub-page, /shipments/prepare or /shipments/from-drive, must load the full page.
export function opensInPanel(segment: string, nextUrl: string | null) {
  if (!SHIPMENT_ID.test(segment) || !nextUrl) return false;
  return nextUrl.split(/[?#]/)[0].replace(/\/+$/, "") === SHIPMENT_LIST_PATH;
}

// A click on a link inside the panel: null when the browser handles it (another site, a file from /api, an anchor on the
// same card), the address otherwise, and whether it stays on the same card (another tab of it: the panel stays one entry
// in history).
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
  return { href: url.pathname + url.search + url.hash, sameCard: url.pathname === here.pathname };
}
