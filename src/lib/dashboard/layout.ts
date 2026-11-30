// The tiles of the executive dashboard as a person arranged them (owner decision of 30.11.2026, design step 3): which
// are shown and in what order, remembered on this device (owner decision: per device, like the theme and the folds) in
// one cookie, "cash|receivables|-revenue|…": a tile key per entry, "-" for a hidden one. Only known keys are read; a
// tile the cookie does not name (a new one) comes at its default place. A hidden tile is still loaded: what needs
// attention in it is said above the tiles.
import { DASHBOARD_TILES, type DashboardTileKey } from "./executive.ts";

export const DASHBOARD_COOKIE = "nexus-dashboard";
export type DashboardLayout = { order: DashboardTileKey[]; hidden: DashboardTileKey[] };
export const DEFAULT_LAYOUT: DashboardLayout = { order: [...DASHBOARD_TILES], hidden: [] };

const known = (key: string): key is DashboardTileKey => (DASHBOARD_TILES as readonly string[]).includes(key);

export function parseLayout(value: string | null | undefined): DashboardLayout {
  const order: DashboardTileKey[] = [], hidden: DashboardTileKey[] = [];
  for (const entry of (value ?? "").split("|").slice(0, DASHBOARD_TILES.length * 2)) {
    const key = entry.startsWith("-") ? entry.slice(1) : entry;
    if (!known(key) || order.includes(key)) continue;
    order.push(key);
    if (entry.startsWith("-")) hidden.push(key);
  }
  // A tile the cookie does not name goes after the named tile that precedes it by default.
  for (const [index, key] of DASHBOARD_TILES.entries()) {
    if (order.includes(key)) continue;
    const before = DASHBOARD_TILES.slice(0, index).findLast(item => order.includes(item));
    order.splice(before ? order.indexOf(before) + 1 : 0, 0, key);
  }
  return { order, hidden };
}

export function isDefaultLayout(layout: DashboardLayout) {
  return !layout.hidden.length && layout.order.every((key, index) => key === DASHBOARD_TILES[index]);
}

export function serializeLayout(layout: DashboardLayout) {
  return isDefaultLayout(layout) ? "" : layout.order.map(key => layout.hidden.includes(key) ? `-${key}` : key).join("|");
}

/** The cookie of a layout; the default one removes the cookie. */
export function layoutCookie(layout: DashboardLayout, secure: boolean) {
  const value = serializeLayout(layout);
  return `${DASHBOARD_COOKIE}=${value}; Path=/; Max-Age=${value ? 31536000 : 0}; SameSite=Lax${secure ? "; Secure" : ""}`;
}

/** Moves a tile among the tiles this person sees: past the next shown one, the hidden ones keep their places. */
export function moveTile(layout: DashboardLayout, key: DashboardTileKey, delta: -1 | 1, present: DashboardTileKey[] = layout.order): DashboardLayout {
  const visible = layout.order.filter(item => present.includes(item));
  const target = visible[visible.indexOf(key) + delta];
  if (!target) return layout;
  const order = [...layout.order];
  const from = order.indexOf(key), to = order.indexOf(target);
  [order[from], order[to]] = [order[to], order[from]];
  return { ...layout, order };
}

export function toggleTile(layout: DashboardLayout, key: DashboardTileKey): DashboardLayout {
  return { ...layout, hidden: layout.hidden.includes(key) ? layout.hidden.filter(item => item !== key) : [...layout.hidden, key] };
}

/** The tiles in the order of the layout, shown and hidden apart. */
export function arrangeTiles<T extends { tile: DashboardTileKey }>(tiles: T[], layout: DashboardLayout) {
  const sorted = [...tiles].sort((a, b) => layout.order.indexOf(a.tile) - layout.order.indexOf(b.tile));
  return { shown: sorted.filter(tile => !layout.hidden.includes(tile.tile)), hidden: sorted.filter(tile => layout.hidden.includes(tile.tile)) };
}
