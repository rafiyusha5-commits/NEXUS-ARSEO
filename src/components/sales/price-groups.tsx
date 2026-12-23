"use client";

import Link from "next/link";
import { useEffect, useId, useState, type MouseEvent } from "react";
import { findPrices, priceGroups, priceHref, priceText, productCount, type PriceColumn, type PriceGroup, type PriceLine } from "@/lib/sales/price-groups";
import { dayText } from "@/lib/ui/format";

const plainClick = (event: MouseEvent) => event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey;

type Shown = { columns: readonly PriceColumn[]; date: string | null; common: string | null; opening: string | null; onOpen: (id: string) => void };

function Line({ line, columns, date, common, opening, onOpen }: Shown & { line: PriceLine }) {
  const priced = Object.keys(line.prices).length > 0, busy = opening === line.id;
  // The whole line opens the card; the link inside is what the keyboard and a screen reader use.
  const open = (event: MouseEvent<HTMLTableRowElement>) => {
    if ((event.target as Element).closest("a") || !plainClick(event) || window.getSelection()?.toString()) return;
    event.currentTarget.querySelector("a")?.click();
  };
  return <tr onClick={open} aria-busy={busy}>
    <th scope="row"><Link href={priceHref(date, line.id)} prefetch={false} scroll={false} onClickCapture={event => { if (plainClick(event)) onOpen(line.id); }}>{line.name}</Link>
      <small>{line.sku}{busy && " · открываем…"}</small></th>
    {priced ? columns.map(column => { const price = line.prices[column.code]; return <td key={column.id}>{price ? <>
      {price.origin === "manual" && <span className="price-manual" title={`Ручная цена: ${price.reason ?? "без причины"}`}><span aria-hidden="true">✎</span><span className="sr-only">ручная цена </span></span>}
      {priceText(price.price, column.whole)}{price.valid_from !== common && <small>с {dayText(price.valid_from)}</small>}</> : "—"}</td>; })
      : <td className="price-none" colSpan={Math.max(columns.length, 1)}><span className="todo-action" aria-hidden="true">Поставить цену</span></td>}
  </tr>;
}

function Brand({ group, open, onToggle, ...shown }: Shown & { group: PriceGroup; open: boolean; onToggle?: () => void }) {
  const id = useId();
  const head = <><span>{group.name}{group.unknown && <small>бренд не в справочнике</small>}</span><span>{productCount(group.lines.length)}{onToggle && <span aria-hidden="true"> {open ? "▴" : "▾"}</span>}</span></>;
  return <section className="todo-list price-brand" aria-label={group.name}>
    {onToggle ? <button type="button" className="todo-fold" aria-expanded={open} aria-controls={id} onClick={onToggle}>{head}</button> : <div className="todo-fold">{head}</div>}
    <div id={id} hidden={!open}>{open && <table className="price-table">
      <thead><tr><th scope="col">Товар</th>{shown.columns.map(column => <th scope="col" key={column.id}>{column.label}<small>{column.note}</small></th>)}
        {!shown.columns.length && <th scope="col"><span className="sr-only">Цена</span></th>}</tr></thead>
      <tbody>{group.lines.map(line => <Line key={line.id} line={line} {...shown}/>)}</tbody>
    </table>}</div>
  </section>;
}

/** Prices by brand: a search over everything, a brand opens by a press, a product opens its card on the right. */
export function PriceGroups({ lines, unpriced, columns, date, common, opened, shown }: {
  lines: readonly PriceLine[]; /** Active products without any price: only for those who may set one. */ unpriced: readonly PriceLine[];
  columns: readonly PriceColumn[]; /** Chosen in «Цены на другую дату». */ date: string | null; common: string | null;
  /** The brand of the product the address opens. */ opened: string | null; /** What the address has open. */ shown: string;
}) {
  const [query, setQuery] = useState("");
  const [without, setWithout] = useState(false);
  const all = priceGroups(lines);
  const [open, setOpen] = useState<ReadonlySet<string>>(() => new Set(opened !== null ? [opened] : all.length === 1 ? [all[0].key] : []));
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
  const pool = without ? unpriced : searching ? [...lines, ...unpriced] : lines;
  const found = findPrices(pool, query);
  const groups = priceGroups(found);
  const fixed = searching || without;
  const everything = all.length > 0 && all.every(group => open.has(group.key));
  const toggle = (key: string) => setOpen(now => { const next = new Set(now); if (!next.delete(key)) next.add(key); return next; });

  return <div className="todo-docs price-list">
    <div className="list-tools">
      <input type="search" className="todo-find" value={query} onChange={event => setQuery(event.target.value)} aria-label="Найти товар" placeholder="Артикул или название" autoComplete="off"/>
      {unpriced.length > 0 && <button type="button" className="list-chip" aria-pressed={without} onClick={() => setWithout(value => !value)}>Без цены: {unpriced.length}</button>}
    </div>
    <p className="journal-found" role="status">
      <span>{searching ? found.length ? `Найдено: ${productCount(found.length)}` : `По запросу «${query.trim()}» ничего не найдено` : without ? `${productCount(unpriced.length)} без цены`
        : `${productCount(lines.length)}, цены за штуку${common ? ` с ${dayText(common)}` : ""}`}</span>
      {!fixed && all.length > 1 && <button type="button" className="text-button" onClick={() => setOpen(everything ? new Set() : new Set(all.map(group => group.key)))}>{everything ? "Свернуть все" : "Раскрыть все"}</button>}
      {fixed && <button type="button" className="text-button" onClick={() => { setQuery(""); setWithout(false); }}>Показать весь прайс</button>}
    </p>
    {groups.map(group => <Brand key={group.key} group={group} open={fixed || open.has(group.key)} onToggle={fixed ? undefined : () => toggle(group.key)}
      columns={without ? [] : columns} date={date} common={common} opening={opening} onOpen={setOpening}/>)}
  </div>;
}
