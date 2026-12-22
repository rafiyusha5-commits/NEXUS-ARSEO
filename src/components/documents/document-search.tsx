"use client";
import { Fragment, useSyncExternalStore, type ReactNode } from "react";
import { matchesSearch } from "@/lib/documents/search";

// One search for the whole «Документы» tab (owner request 13.12.2026): the box at the top of the tab and the lists
// below it share the query through this small store, so the files of the Drive folder and the documents already in
// Nexus are filtered together without reloading the page.
let query = "";
const listeners = new Set<() => void>();
export function setDocumentSearch(value: string) {
  const started = !query && Boolean(value);
  query = value;
  for (const listener of listeners) listener();
  // On the compact tab the list is a folded block: the first letter typed opens it and brings it under the box.
  if (started && typeof document !== "undefined") {
    const list = document.querySelector<HTMLDetailsElement>('details[data-fold="shipdocs.list"]');
    if (list) { list.open = true; list.scrollIntoView({ block: "nearest" }); }
  }
}
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function useDocumentSearch(): string {
  return useSyncExternalStore(subscribe, () => query, () => "");
}

export function DocumentSearchBox() {
  const value = useDocumentSearch();
  return <div className="doc-tab-search" role="search">
    <label>Поиск документа<input type="search" value={value} onChange={event => setDocumentSearch(event.target.value)}
      placeholder="Название, номер или вид: «CMR», «инвойс 12», «ДС»"/></label>
    {value && <button className="ghost compact" type="button" onClick={() => setDocumentSearch("")}>Сбросить</button>}
  </div>;
}

export type SearchableRow = { key: string; text: string; node: ReactNode };
export type SearchableGroup = { name: string; summary: string; open: boolean; rows: SearchableRow[] };

/** The documents already in Nexus, by the Drive folder they came from; rows are rendered on the server. */
export function SearchableDocumentGroups({ groups, empty }: { groups: SearchableGroup[]; empty: ReactNode }) {
  const value = useDocumentSearch();
  const shown = groups.map(group => ({ ...group, rows: group.rows.filter(row => matchesSearch(`${row.text} ${group.name}`, value)) }))
    .filter(group => group.rows.length > 0);
  if (!groups.some(group => group.rows.length)) return <>{empty}</>;
  return <>
    {value && <p className="form-help" role="status">Найдено документов: {shown.reduce((sum, group) => sum + group.rows.length, 0)}</p>}
    {shown.map(group => <details className="docs-folder" key={group.name} open={value ? true : group.open}>
      <summary><span className="docs-folder-name">{group.name}</span><span className="docs-count">{group.rows.length}</span><span className="docs-folder-summary">{group.summary}</span></summary>
      {group.rows.map(row => <Fragment key={row.key}>{row.node}</Fragment>)}
    </details>)}
    {value && !shown.length && <p className="empty-state">Документы по запросу «{value}» не найдены.</p>}
  </>;
}
