"use client";

import Link from "next/link";
import { useEffect, useId, useState, type MouseEvent } from "react";
import { PendingSubmitButton } from "@/components/pending-submit-button";
import { plural } from "@/lib/documents/todo-list";
import { EXPENSE_FILTERS, EXPENSE_TYPE_LABELS, expenseGroups, expenseState, expenseStep, filterOf, financeHref, findExpenses, moneyText,
  type CostState, type CostVersion, type ExpenseFilter, type ExpenseGroup, type ExpenseLine, type ExpenseStep } from "@/lib/finance/expense-groups";
import { dayText } from "@/lib/ui/format";

type Action = (data: FormData) => void | Promise<void>;
/** Steps the viewer has the right to take. */
export type ExpenseRights = Record<ExpenseStep, boolean> & { calculate: boolean; approve: boolean };
type Shown = { rights: ExpenseRights; /** The list shows one shipment only. */ only: string | null; opening: string | null; onOpen: (id: string) => void; confirm: Action; pay: Action };

const plainClick = (event: MouseEvent) => event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey;
const expensesCount = (n: number) => `${n} ${plural(n, "расход", "расхода", "расходов")}`;

function Step({ line, rights, only, confirm, pay }: Pick<Shown, "rights" | "only" | "confirm" | "pay"> & { line: ExpenseLine }) {
  const step = expenseStep(line);
  if (!step || !rights[step]) return <span className={`cost-state${line.status === "paid" ? " cost-ok" : ""}`}>{expenseState(line)}</span>;
  // How to spread an expense changes the landed cost of every product: it is chosen in the card, not by one press.
  if (step === "allocate") return <Link className="todo-action" href={financeHref({ shipment: only, expense: line.id })} prefetch={false} scroll={false}>Распределить</Link>;
  return <form action={step === "confirm" ? confirm : pay}>
    <input type="hidden" name="p_expense_id" value={line.id}/>{only && <input type="hidden" name="at_shipment" value={only}/>}
    <PendingSubmitButton className="todo-action" pendingText="Сохраняем…">{step === "confirm" ? "Подтвердить" : "Отметить оплату"}</PendingSubmitButton>
  </form>;
}

function Line({ line, opening, onOpen, ...shown }: Shown & { line: ExpenseLine }) {
  const busy = opening === line.id;
  // The whole line opens the card; the link inside is what the keyboard and a screen reader use.
  const open = (event: MouseEvent<HTMLLIElement>) => {
    if ((event.target as Element).closest("a,button,form") || !plainClick(event) || window.getSelection()?.toString()) return;
    event.currentTarget.querySelector<HTMLAnchorElement>(".cost-name")?.click();
  };
  return <li className={`cost-row${line.status === "cancelled" || line.status === "reversed" ? " cost-off" : ""}`} onClick={open} aria-busy={busy}>
    <span className="cost-what"><Link className="cost-name" href={financeHref({ shipment: shown.only, expense: line.id })} prefetch={false} scroll={false}
      onClickCapture={event => { if (plainClick(event)) onOpen(line.id); }}>{EXPENSE_TYPE_LABELS[line.type] ?? line.type}</Link>
      <small>{line.payee ?? "получатель не указан"}{busy && " · открываем…"}</small></span>
    <time className="cost-day" dateTime={line.date}>{dayText(line.date)}</time>
    <b className="cost-sum">{moneyText(line.amount, line.currency)}</b>
    <span className="cost-step"><Step line={line} {...shown}/></span>
  </li>;
}

const COST_TEXT = (cost: CostState) => {
  if (cost.kind === "wait") return `Себестоимость: сначала распределите ещё ${expensesCount(cost.count)}`;
  if (cost.kind === "ready") return "Все расходы распределены, можно считать себестоимость";
  const { version } = cost, total = moneyText(version.total, version.currency);
  if (cost.kind === "stale") return `После расчёта версии ${version.version} расходы изменились: рассчитайте новую`;
  return cost.kind === "draft" ? `Себестоимость рассчитана: ${total}. Проверьте и утвердите` : `✓ Себестоимость утверждена: ${total}`;
};

function Cost({ group, cost, rights, only }: { group: ExpenseGroup; cost: CostState; rights: ExpenseRights; only: string | null }) {
  const href = financeHref({ shipment: only, cost: group.key });
  const label = (cost.kind === "ready" || cost.kind === "stale") && rights.calculate ? "Рассчитать себестоимость"
    : cost.kind === "draft" ? rights.approve ? "Проверить и утвердить" : "Посмотреть расчёт" : cost.kind === "approved" || cost.kind === "stale" ? "Посмотреть расчёт" : null;
  return <div className="cost-foot"><span className={cost.kind === "approved" ? "cost-ok" : undefined}>{COST_TEXT(cost)}</span>
    {label && <Link className="todo-action" href={href} prefetch={false} scroll={false}>{label}</Link>}</div>;
}

const LEFT = (group: ExpenseGroup) => {
  if (group.left) return `осталось ${group.left} ${plural(group.left, "дело", "дела", "дел")}`;
  if (group.cost && group.cost.kind !== "approved") return group.cost.kind === "draft" ? "утвердить себестоимость" : "посчитать себестоимость";
  return group.count ? "✓ всё оплачено" : "✓ готово";
};

function Shipment({ group, lines, open, onToggle, whole, ...shown }: Shown & { group: ExpenseGroup; lines: readonly ExpenseLine[]; open: boolean; onToggle?: () => void; /** No filter: the cost is under the list. */ whole: boolean }) {
  const id = useId();
  const head = <><span>{group.name}<small>{group.count ? `${expensesCount(group.count)} на ${group.totals.join(" + ")}` : group.lines.length ? "фактических расходов нет" : "расходов нет"}</small></span>
    <span className={group.done ? "cost-ok" : undefined}>{LEFT(group)}{onToggle && <span aria-hidden="true"> {open ? "▴" : "▾"}</span>}</span></>;
  return <section className="todo-list cost-group" aria-label={group.name}>
    {onToggle ? <button type="button" className="todo-fold" aria-expanded={open} aria-controls={id} onClick={onToggle}>{head}</button> : <div className="todo-fold">{head}</div>}
    <div id={id} hidden={!open}>{open && <>
      {lines.length > 0 && <ul>{lines.map(line => <Line key={line.id} line={line} {...shown}/>)}</ul>}
      {whole && group.cost && <Cost group={group} cost={group.cost} rights={shown.rights} only={shown.only}/>}
    </>}</div>
  </section>;
}

/** Expenses by shipment: a search and the next step over everything, a shipment opens by a press, an expense opens its
 *  card on the right. Shipments with nothing left to do are folded together. */
export function ExpenseGroups({ lines, versions, opened, shown, ...rest }: Omit<Shown, "opening" | "onOpen"> & {
  lines: readonly ExpenseLine[]; /** null — the viewer does not work with the landed cost. */ versions: readonly CostVersion[] | null;
  /** The shipment of what the address opens. */ opened: string | null; /** What the address has open. */ shown: string;
}) {
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<ExpenseFilter | null>(null);
  const [finished, setFinished] = useState(false);
  const all = expenseGroups(lines, versions);
  const [open, setOpen] = useState<ReadonlySet<string>>(() => new Set([...(opened !== null ? [opened] : []), ...(all.length === 1 ? [all[0].key] : [])]));
  const [opening, setOpening] = useState<string | null>(null);
  const [seen, setSeen] = useState(shown);
  if (seen !== shown) {
    setSeen(shown); setOpening(null);
    // A new expense opens its card: its shipment is open under it.
    if (opened !== null && !open.has(opened)) setOpen(new Set([...open, opened]));
  }
  // The browser's Back returns to a page kept in memory: nothing is being opened there.
  useEffect(() => {
    const clear = () => setOpening(null);
    window.addEventListener("pageshow", clear);
    return () => window.removeEventListener("pageshow", clear);
  }, []);

  const searching = query.trim() !== "", picked = searching || filter !== null;
  const found = findExpenses(lines, filter, query), here = new Set(found.map(line => line.shipmentId ?? ""));
  const inGroup = (group: ExpenseGroup) => picked ? group.lines.filter(line => found.includes(line)) : group.lines;
  const chips = EXPENSE_FILTERS.map(item => ({ ...item, count: lines.filter(line => filterOf(line) === item.code).length })).filter(item => item.count > 0 || item.code === filter);
  const waiting = all.filter(group => !group.done), done = all.filter(group => group.done);
  const toggle = (key: string) => setOpen(now => { const next = new Set(now); if (!next.delete(key)) next.add(key); return next; });
  const show = (group: ExpenseGroup) => <Shipment key={group.key} group={group} lines={inGroup(group)} open={picked || open.has(group.key)} onToggle={picked ? undefined : () => toggle(group.key)}
    whole={!picked} opening={opening} onOpen={setOpening} {...rest}/>;
  const steps = lines.filter(line => expenseStep(line) !== null).length;
  if (!all.length) return null;

  return <div className="todo-docs cost-list">
    <div className="list-tools">
      <input type="search" className="todo-find" value={query} onChange={event => setQuery(event.target.value)} aria-label="Найти расход" placeholder="Поставка, получатель или сумма" autoComplete="off"/>
      {chips.map(item => <button type="button" className="list-chip" key={item.code} aria-pressed={filter === item.code} onClick={() => setFilter(now => now === item.code ? null : item.code)}>{item.label}: {item.count}</button>)}
    </div>
    <p className="journal-found" role="status">
      <span>{picked ? found.length ? `Найдено: ${expensesCount(found.length)}` : searching ? `По запросу «${query.trim()}» ничего не найдено` : "Таких расходов нет"
        : steps ? `${expensesCount(steps)} ${plural(steps, "ждёт", "ждут", "ждут")} действия` : "Все расходы оплачены"}</span>
      {picked && <button type="button" className="text-button" onClick={() => { setQuery(""); setFilter(null); }}>Показать все расходы</button>}
    </p>
    {picked ? all.filter(group => here.has(group.key)).map(show) : <>
      {waiting.map(show)}
      {done.length > 0 && (waiting.length > 0 || done.length > 3) ? <>
        <div className="todo-list"><button type="button" className="todo-fold" aria-expanded={finished} onClick={() => setFinished(value => !value)}>
          <span>Готово: {done.length} {plural(done.length, "поставка", "поставки", "поставок")}</span><span aria-hidden="true">{finished ? "▴" : "▾"}</span></button></div>
        {done.filter(group => finished || open.has(group.key)).map(show)}
      </> : done.map(show)}
    </>}
  </div>;
}
