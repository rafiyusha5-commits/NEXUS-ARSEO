"use client";

import Link from "next/link";
import { useEffect, useState, type MouseEvent, type ReactNode } from "react";
import { matchesSearch } from "@/lib/documents/search";
import { documentsCount, plural, todoTitle, type DocumentItem, type DocumentTodoList } from "@/lib/documents/todo-list";

const MARK: Record<DocumentItem["mark"], [string, string]> = {
  need: ["!", "Нужно сделать"], new: ["+", "Новые файлы"], reading: ["…", "Nexus читает"], check: ["?", "Нужно проверить"], ok: ["✓", "Готово"],
};
const plainClick = (event: MouseEvent) => event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey;

function Row({ item, busy, onOpen }: { item: DocumentItem; busy: boolean; onOpen: (key: string) => void }) {
  const [sign, meaning] = MARK[item.mark];
  const body = <>
    <span className="todo-mark" aria-hidden="true">{sign}</span>
    <span className="todo-text">
      <span className="sr-only">{meaning}: </span>
      <strong>{item.title}</strong>
      {item.line && <small>{item.line}</small>}
      {item.mark === "reading" && <small>Nexus читает документ, подождите</small>}
      {item.why.map(why => <small className="todo-why" key={why}>{why}</small>)}
    </span>
    {item.href && <span className={item.action ? "todo-action" : "todo-go"} aria-hidden={!item.action}>{busy ? "Открываем…" : item.action ?? "›"}</span>}
  </>;
  const className = `todo-row todo-${item.mark}`;
  // Not fetched ahead: a shipment has dozens of documents, and in the panel over the list a link Next fetched ahead
  // changes the address without the content (shipment-side-panel.tsx).
  return item.href
    ? <Link className={className} href={item.href} prefetch={false} scroll={false} data-document={item.documentId ?? undefined} aria-busy={busy}
        onClickCapture={event => { if (plainClick(event)) onOpen(item.key); }}>{body}</Link>
    : <div className={className}>{body}</div>;
}

/** The same rows without «дела» and «Готово»: a shelf of the journal, results of a search. */
export function DocumentRows({ items }: { items: readonly DocumentItem[] }) {
  const [opening, setOpening] = useState<string | null>(null);
  useEffect(() => {
    const clear = () => setOpening(null);
    window.addEventListener("pageshow", clear);
    return () => window.removeEventListener("pageshow", clear);
  }, []);
  return <>{items.map(item => <Row key={item.key} item={item} busy={opening === item.key} onOpen={setOpening}/>)}</>;
}

/** One list for every place with documents: what to do, then «Готово» folded, with a search over both. */
export function DocumentTodoListView({ list, scope, menus, shown, notice, empty = "Документов пока нет." }: {
  list: DocumentTodoList; /** «в поставке», «клиента» — after the number of documents. */ scope: string;
  menus?: ReactNode; /** What the address has open: a row stops saying «Открываем…» once it changes. */ shown: string;
  notice?: ReactNode; empty?: string;
}) {
  const [query, setQuery] = useState("");
  const [folded, setFolded] = useState(true);
  const [opening, setOpening] = useState<string | null>(null);
  const [seen, setSeen] = useState(shown);
  if (seen !== shown) { setSeen(shown); setOpening(null); }
  // The browser's Back returns to a page kept in memory: nothing is being opened there.
  useEffect(() => {
    const clear = () => setOpening(null);
    window.addEventListener("pageshow", clear);
    return () => window.removeEventListener("pageshow", clear);
  }, []);

  const searching = query.trim() !== "";
  const todo = list.todo.filter(item => matchesSearch(item.search, query));
  const ready = list.ready.map(group => ({ ...group, items: group.items.filter(item => matchesSearch(item.search, query)) })).filter(group => group.items.length);
  const readyCount = list.ready.reduce((sum, group) => sum + group.items.length, 0);
  const found = todo.length + ready.reduce((sum, group) => sum + group.items.length, 0);
  const row = (item: DocumentItem) => <Row key={item.key} item={item} busy={opening === item.key} onOpen={setOpening}/>;
  const open = searching || !folded;

  return <section className="todo-docs" aria-label="Документы">
    <div className="todo-head">
      <div><h2>{todoTitle(list.todo.length)}</h2><p>{list.documents ? `${documentsCount(list.documents)} ${scope}` : empty}</p></div>
      {menus && <div className="todo-menus">{menus}</div>}
    </div>
    {notice}
    {list.documents + list.todo.length > 5 && <input type="search" className="todo-find" value={query} onChange={event => setQuery(event.target.value)}
      aria-label="Найти документ" placeholder="Найти: CMR, инвойс, номер"/>}
    {searching && <p className="form-help" role="status">{found ? `${plural(found, "Найден", "Найдено", "Найдено")}: ${found}` : `По запросу «${query.trim()}» ничего не найдено.`}</p>}
    {!searching && !list.todo.length && list.documents > 0 && <p className="todo-done">По документам делать ничего не нужно</p>}
    {todo.length > 0 && <div className="todo-list">{todo.map(row)}</div>}
    {readyCount > 0 && (!searching || ready.length > 0) && <div className="todo-list">
      {!searching && <button type="button" className="todo-fold" aria-expanded={open} onClick={() => setFolded(value => !value)}>
        <span><span aria-hidden="true">✓ </span>Готово: {readyCount}</span><span>{open ? "скрыть" : "показать"} <span aria-hidden="true">{open ? "▴" : "▾"}</span></span></button>}
      {open && ready.map(group => <div key={group.name}><h3 className="todo-group">{group.name}</h3>{group.items.map(row)}</div>)}
    </div>}
    {!searching && list.later.length > 0 && <p className="form-help">Позже понадобится: {list.later.join(", ")}.</p>}
  </section>;
}
