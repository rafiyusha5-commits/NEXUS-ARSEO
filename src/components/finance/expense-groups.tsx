"use client";

import Link from "next/link";
import { useEffect, useId, useState, type MouseEvent, type ReactNode } from "react";
import { useFormStatus } from "react-dom";
import { plural } from "@/lib/documents/todo-list";
import { EXPENSE_TYPE_LABELS, STEP_LABELS, expenseGroups, expensesCount, expenseState, expenseStep, financeHref, findExpenses, groupStage, jobsOf, moneyText,
  type CostState, type CostVersion, type ExpenseGroup, type ExpenseLine, type ExpenseRights } from "@/lib/finance/expense-groups";
import { dayText } from "@/lib/ui/format";

type Action = (data: FormData) => void | Promise<void>;
type Shown = { rights: ExpenseRights; /** The list shows one shipment only. */ only: string | null; /** The usual currency of the landed cost. */ target: string; calculate: Action; opening: string | null; onOpen: (key: string) => void };

const plainClick = (event: MouseEvent) => event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey;
const things = (n: number) => `${n} ${plural(n, "дело", "дела", "дел")}`;
const withdrawn = (line: ExpenseLine) => line.status === "cancelled" || line.status === "reversed";

/** The four parts of a row: the mark, what it is, the sum, and the button that says what will be done. */
function Parts({ mark, name, notes, sum, tenge, action }: { mark: string; name: string; notes: ReactNode; sum?: string; tenge?: string | null; action: ReactNode }) {
  return <><span className="todo-mark" aria-hidden="true">{mark}</span><span className="todo-text"><strong>{name}</strong>{notes}</span>
    <span className="job-sum">{sum && <b>{sum}</b>}{tenge && <small>{tenge}</small>}</span>{action}</>;
}

function Line({ line, rights, only, opening, onOpen }: Shown & { line: ExpenseLine }) {
  const step = expenseStep(line), mine = step !== null && rights[step], off = withdrawn(line);
  return <Link className={`todo-row job-row ${mine ? step === "pay" ? "todo-check" : "todo-need" : line.status === "paid" ? "todo-ok" : ""}${off ? " job-off" : ""}`} href={financeHref({ shipment: only, expense: line.id })} prefetch={false} scroll={false}
    aria-busy={opening === line.id} onClick={event => { if (plainClick(event)) onOpen(line.id); }}>
    <Parts mark={off ? "×" : step ? step === "pay" ? "₸" : "!" : line.status === "paid" ? "✓" : "·"} name={EXPENSE_TYPE_LABELS[line.type] ?? line.type}
      notes={<><small>{line.payee ?? "получатель не указан"} · {dayText(line.date)}{opening === line.id && " · открываем…"}</small>{step && !line.planned && !line.document && <small className="warning-text">документ не приложен</small>}</>}
      sum={moneyText(line.amount, line.currency)} tenge={line.currency !== "KZT" && line.tenge !== null ? moneyText(line.tenge, "KZT") : null}
      action={mine ? <span className="todo-action">{STEP_LABELS[step]}</span> : <span className="job-state">{expenseState(line).replace("✓ ", "")}<span aria-hidden="true"> ›</span></span>}/>
  </Link>;
}

const COST_NOTES = { ready: "все расходы распределены, можно считать", stale: "расходы изменились после расчёта, нужен новый", draft: "рассчитана, проверьте по декларации", approved: "утверждена и записана в партии" } as const;

/** The row is the button: the calculation is made by one press, its card opens. */
function CalculateRow({ children }: { children: (busy: boolean) => ReactNode }) {
  const { pending } = useFormStatus();
  return <button type="submit" className="todo-row job-row todo-need" disabled={pending} aria-busy={pending}>{children(pending)}</button>;
}

function Cost({ group, cost, rights, only, target, calculate, opening, onOpen }: Shown & { group: ExpenseGroup; cost: CostState }) {
  if (cost.kind === "wait") return <div className="todo-row job-row job-later"><Parts mark="₸" name="Себестоимость" notes={<small>посчитается, когда распределите ещё {expensesCount(cost.count)}</small>} action={<span/>}/></div>;
  const note = COST_NOTES[cost.kind], sum = cost.kind === "ready" ? undefined : moneyText(cost.version.total, cost.version.currency);
  if ((cost.kind === "ready" || cost.kind === "stale") && rights.calculate) return <form action={calculate}>
    <input type="hidden" name="shipment_id" value={group.key}/><input type="hidden" name="target_currency_id" value={target}/><input type="hidden" name="at_cost" value={group.key}/>{only && <input type="hidden" name="at_shipment" value={only}/>}
    <CalculateRow>{busy => <Parts mark="!" name="Себестоимость" notes={<small>{note}</small>} action={<span className="todo-action">{busy ? "Считаем…" : cost.kind === "ready" ? "Рассчитать" : "Пересчитать"}</span>}/>}</CalculateRow></form>;
  const mine = cost.kind === "draft" && rights.approve, key = `cost:${group.key}`;
  return <Link className={`todo-row job-row ${mine ? "todo-need" : cost.kind === "approved" ? "todo-ok" : ""}`} href={financeHref({ shipment: only, cost: group.key })} prefetch={false} scroll={false}
    aria-busy={opening === key} onClick={event => { if (plainClick(event)) onOpen(key); }}>
    <Parts mark={cost.kind === "approved" ? "✓" : mine ? "!" : "₸"} name="Себестоимость" notes={<small>{note}{opening === key && " · открываем…"}</small>} sum={sum}
      action={mine ? <span className="todo-action">Проверить</span> : <span className="job-state">{cost.kind === "approved" ? "Утверждена" : cost.kind === "draft" ? "Ждёт утверждения" : "Ждёт расчёта"}<span aria-hidden="true"> ›</span></span>}/></Link>;
}

/** What is finished in a shipment, by kind: paid, planned, cancelled. */
function readyText(lines: readonly ExpenseLine[]): string {
  const paid = lines.filter(line => !line.planned && !withdrawn(line)).length, planned = lines.filter(line => line.planned && !withdrawn(line)).length, off = lines.filter(withdrawn).length;
  const text = [paid ? `✓ Готово: ${expensesCount(paid)}` : "", planned ? `план: ${planned}` : "", off ? `отменено: ${off}` : ""].filter(Boolean).join(", ");
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function Shipment({ group, found, open, onToggle, ...shown }: Shown & { group: ExpenseGroup; /** A search: only these, without the cost. */ found: readonly ExpenseLine[] | null; open: boolean; onToggle?: () => void }) {
  const id = useId(), [ready, setReady] = useState(false), { stage, text, done } = groupStage(group);
  const first = group.lines.filter(line => ["confirm", "allocate"].includes(expenseStep(line) ?? "")), pay = group.lines.filter(line => expenseStep(line) === "pay"), rest = group.lines.filter(line => expenseStep(line) === null);
  const rows = (lines: readonly ExpenseLine[]) => lines.map(line => <Line key={line.id} line={line} {...shown}/>);
  // With nothing else to show the finished ones are open at once.
  const alone = !first.length && !pay.length && !group.cost;
  const head = <><span>{group.name}<small>{group.count ? `${expensesCount(group.count)} на ${group.totals.join(" + ")}` : group.lines.length ? "фактических расходов нет" : "расходов нет"}</small></span>
    <span className={`job-where${done ? " cost-ok" : ""}`}>{stage && <span className="job-steps" aria-hidden="true">{[1, 2, 3, 4].map(step => <i key={step} className={step <= stage ? "on" : undefined}/>)}</span>}<span>{text}{onToggle && <span aria-hidden="true"> {open ? "▴" : "▾"}</span>}</span></span></>;
  return <section className="todo-list cost-group" aria-label={group.name}>
    {onToggle ? <button type="button" className="todo-fold" aria-expanded={open} aria-controls={id} onClick={onToggle}>{head}</button> : <div className="todo-fold">{head}</div>}
    <div id={id} hidden={!open}>{open && (found ? rows(found) : <>
      {rows(first)}{group.cost && <Cost group={group} cost={group.cost} {...shown}/>}{rows(pay)}
      {rest.length > 0 && (alone ? rows(rest) : <><button type="button" className="todo-fold job-ready" aria-expanded={ready} onClick={() => setReady(value => !value)}><span>{readyText(rest)}</span><span aria-hidden="true">{ready ? "▴" : "▾"}</span></button>{ready && rows(rest)}</>)}
    </>)}</div>
  </section>;
}

/** Expenses as a list of things to do, by shipment (owner decision 23.12.2026): only what waits for an action is on the
 *  screen, in the order of the work; the finished is folded. «Разобрать по порядку» opens the first thing, and every card
 *  leads to the next one. */
export function ExpenseGroups({ lines, versions, opened, shown, ...rest }: Omit<Shown, "opening" | "onOpen"> & {
  lines: readonly ExpenseLine[]; /** null — the viewer does not work with the landed cost. */ versions: readonly CostVersion[] | null;
  /** The shipment of what the address opens. */ opened: string | null; /** What the address has open. */ shown: string;
}) {
  const { rights, only } = rest;
  const [query, setQuery] = useState("");
  const [finished, setFinished] = useState(false);
  const all = expenseGroups(lines, versions), waiting = all.filter(group => !group.done), done = all.filter(group => group.done);
  // The first shipments with something to do are open at once: the work is on the first screen.
  const [open, setOpen] = useState<ReadonlySet<string>>(() => new Set([...(opened !== null ? [opened] : []), ...(all.length === 1 ? [all[0].key] : all.filter(group => jobsOf(group, rights).length).slice(0, 2).map(group => group.key))]));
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
  if (!all.length) return null;

  const searching = query.trim() !== "", found = searching ? findExpenses(lines, query) : [];
  const jobs = all.flatMap(group => jobsOf(group, rights)), others = lines.filter(line => expenseStep(line) !== null).length, works = Object.values(rights).some(Boolean);
  const toggle = (key: string) => setOpen(now => { const next = new Set(now); if (!next.delete(key)) next.add(key); return next; });
  const show = (group: ExpenseGroup) => <Shipment key={group.key} group={group} found={searching ? group.lines.filter(line => found.includes(line)) : null} open={searching || open.has(group.key)} onToggle={searching ? undefined : () => toggle(group.key)}
    opening={opening} onOpen={setOpening} {...rest}/>;
  const size = `${expensesCount(lines.filter(line => !withdrawn(line)).length)} по ${all.length} ${plural(all.length, "поставке", "поставкам", "поставкам")}`;

  return <div className="todo-docs cost-list">
    <div className="todo-head"><div><h2>{jobs.length ? `Осталось ${things(jobs.length)}` : !works ? "Расходы по поставкам" : others ? "Ваших дел здесь нет" : "Всё сделано"}</h2>
      <p>{size}{!jobs.length && others > 0 && `, ${others} ${plural(others, "ждёт", "ждут", "ждут")} действия${works ? " других сотрудников" : ""}`}</p></div>
      {jobs.length > 1 && <Link className="job-go" href={financeHref({ shipment: only, [jobs[0].kind]: jobs[0].id })} prefetch={false} scroll={false}>Разобрать по порядку</Link>}</div>
    <input type="search" className="todo-find" value={query} onChange={event => setQuery(event.target.value)} aria-label="Найти расход" placeholder="Поставка, получатель или сумма" autoComplete="off"/>
    <p className="journal-found" role="status" hidden={!searching}>{searching && <><span>{found.length ? `Найдено: ${expensesCount(found.length)}` : `По запросу «${query.trim()}» ничего не найдено`}</span>
      <button type="button" className="text-button" onClick={() => setQuery("")}>Показать все расходы</button></>}</p>
    {searching ? all.filter(group => group.lines.some(line => found.includes(line))).map(show) : <>
      {waiting.map(show)}
      {done.length > 0 && (waiting.length > 0 || done.length > 3) ? <>
        <div className="todo-list"><button type="button" className="todo-fold" aria-expanded={finished} onClick={() => setFinished(value => !value)}>
          <span>✓ Готово: {done.length} {plural(done.length, "поставка", "поставки", "поставок")}</span><span aria-hidden="true">{finished ? "▴" : "▾"}</span></button></div>
        {done.filter(group => finished || open.has(group.key)).map(show)}
      </> : done.map(show)}
    </>}
  </div>;
}
