import { normalizeSearch } from "../documents/search.ts";

// Search and quick filters over a register (owner decision of 23.12.2026, docs/list-search.md): the whole list is on the
// page, so a row is found wherever it stands. Pure functions; the search field is src/components/lists/list-search.tsx.

export type ListItem = { id: string; /** Everything the search looks at. */ text: string; /** Filters the row belongs to. */ keys?: readonly string[] };
export type ListFilter = { code: string; label: string };
export type ListPick = { query: string; filter: string | null };

/** Rows shown at once; the rest opens by «Показать ещё». */
export const LIST_STEP = 100;

/** Text to search in: names in every language, numbers, codes; empty values are skipped. */
export function searchText(...parts: readonly unknown[]): string {
  return parts.flatMap(part => part && typeof part === "object" ? Object.values(part) : [part])
    .filter(part => typeof part === "string" || typeof part === "number").join(" ");
}

/** Rows with every word of the query, in any order. What is typed without a space is one piece: «EX-103» does not find the
 *  article EX-107 of the batch LOT-1030, and «23.12.2026» is that very day. */
export function findInList<T extends ListItem>(rows: readonly T[], { query, filter }: ListPick): T[] {
  const words = query.split(/\s+/).map(normalizeSearch).filter(Boolean);
  return rows.filter(row => {
    if (filter !== null && !row.keys?.includes(filter)) return false;
    if (!words.length) return true;
    const text = normalizeSearch(row.text);
    return words.every(word => text.includes(word));
  });
}

/** Filters that have rows, with their number; the pressed one stays, so that it can be released. */
export function countFilters(rows: readonly ListItem[], filters: readonly ListFilter[], pressed: string | null) {
  return filters.map(filter => ({ ...filter, count: rows.filter(row => row.keys?.includes(filter.code)).length }))
    .filter(filter => filter.count > 0 || filter.code === pressed);
}

/** The search kept in the address: the browser's Back from a card returns to the same rows. */
export function readPick(search: string, filters: readonly ListFilter[]): ListPick {
  const params = new URLSearchParams(search), filter = params.get("filter");
  return { query: (params.get("q") ?? "").slice(0, 200), filter: filters.some(item => item.code === filter) ? filter : null };
}

/** The address with this search; every other parameter is kept, except the page of the former page-by-page list. */
export function pickAddress(pathname: string, search: string, { query, filter }: ListPick): string {
  const params = new URLSearchParams(search);
  params.delete("page");
  if (query.trim()) params.set("q", query); else params.delete("q");
  if (filter) params.set("filter", filter); else params.delete("filter");
  const text = params.toString();
  return text ? `${pathname}?${text}` : pathname;
}
