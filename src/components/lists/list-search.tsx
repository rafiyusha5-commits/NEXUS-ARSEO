"use client";

import { Fragment, useEffect, useRef, useState, type ReactNode } from "react";
import { useSearchParams } from "next/navigation";
import { plural } from "@/lib/documents/todo-list";
import { LIST_STEP, countFilters, findInList, pickAddress, readPick, type ListFilter, type ListItem, type ListPick } from "@/lib/ui/list-search";

export type ListRow = ListItem & { node: ReactNode };
const NO_FILTERS: readonly ListFilter[] = [];

/** A register with a search above it: the field, quick filters with counts, the rows found. A table when `head` is given,
 *  otherwise a list of links. The rows come ready, so a screen keeps its own look and rights. */
export function ListSearch({ label, placeholder, nouns, all, filters = NO_FILTERS, rows, head, wrapClass = "table-wrap", tableClass }: {
  /** Name of the field for a screen reader: «Найти заказ». */ label: string; placeholder: string;
  /** «заказ», «заказа», «заказов». */ nouns: readonly [string, string, string]; /** «Показать все заказы». */ all: string;
  filters?: readonly ListFilter[]; rows: readonly ListRow[]; head?: ReactNode; wrapClass?: string; tableClass?: string;
}) {
  const params = useSearchParams();
  const [pick, setPick] = useState<ListPick>(() => readPick(params.toString(), filters));
  const [limit, setLimit] = useState(LIST_STEP);
  const written = useRef(pick);

  // The address changed without this field: the menu opened the same screen again, or the browser went back.
  useEffect(() => {
    const now = readPick(window.location.search, filters);
    if (now.query === written.current.query && now.filter === written.current.filter) return;
    written.current = now;
    setPick(now); setLimit(LIST_STEP);
  }, [params, filters]);

  const change = (next: ListPick) => {
    setPick(next); setLimit(LIST_STEP);
    written.current = { query: next.query.trim() ? next.query : "", filter: next.filter };
    // A browser refuses too many changes of the address in a row; the search itself does not depend on it.
    try { window.history.replaceState(null, "", pickAddress(window.location.pathname, window.location.search, next)); } catch { /* the address stays as it was */ }
  };

  const searching = pick.query.trim() !== "", picked = searching || pick.filter !== null;
  const found = picked ? findInList(rows, pick) : rows, shown = found.slice(0, limit), rest = found.length - shown.length;
  const number = (value: number) => value.toLocaleString("ru-RU");
  const body = shown.map(row => <Fragment key={row.id}>{row.node}</Fragment>);
  if (!rows.length) return null;

  return <div className="list-search">
    <div className="list-tools" role="search">
      <input type="search" className="todo-find" value={pick.query} maxLength={200} onChange={event => change({ ...pick, query: event.target.value })} aria-label={label} placeholder={placeholder} autoComplete="off"/>
      {countFilters(rows, filters, pick.filter).map(item => <button type="button" className="list-chip" key={item.code} aria-pressed={pick.filter === item.code}
        onClick={() => change({ ...pick, filter: pick.filter === item.code ? null : item.code })}>{item.label}: {number(item.count)}</button>)}
    </div>
    <p className="journal-found" role="status">
      <span>{!picked ? `${number(rows.length)} ${plural(rows.length, ...nouns)}` : found.length ? `Найдено: ${number(found.length)} из ${number(rows.length)}`
        : searching ? `По запросу «${pick.query.trim()}» ничего не найдено` : "Ничего не найдено"}</span>
      {picked && <button type="button" className="text-button" onClick={() => change({ query: "", filter: null })}>{all}</button>}
    </p>
    {found.length > 0 && (head ? <div className={wrapClass}><table className={tableClass}><thead>{head}</thead><tbody>{body}</tbody></table></div> : <div className="reference-list">{body}</div>)}
    {rest > 0 && <div className="list-more"><button type="button" className="ghost" onClick={() => setLimit(now => now + LIST_STEP)}>Показать ещё {number(Math.min(rest, LIST_STEP))}</button>
      <small>Показано {number(shown.length)} из {number(found.length)}</small></div>}
  </div>;
}
