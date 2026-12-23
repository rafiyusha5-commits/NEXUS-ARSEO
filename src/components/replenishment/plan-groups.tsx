"use client";

import Link from "next/link";
import { useEffect, useId, useState, type MouseEvent } from "react";
import { plural } from "@/lib/documents/todo-list";
import { findPlans, piecesText, PLAN_STEPS, planFilters, planGroups, planHref, planState, planStep, plansText, productsText, type Plan, type PlanGoods, type PlanStep } from "@/lib/replenishment/purchase-plans";
import { dayText } from "@/lib/ui/format";

type Shown = { goods: Readonly<Record<string, PlanGoods>>; /** Steps the viewer has the right to take. */ mine: Readonly<Record<PlanStep, boolean>>; opening: string | null; onOpen: (id: string) => void };
const plainClick = (event: MouseEvent) => event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey;

function Row({ plan, goods, mine, opening, onOpen }: Shown & { plan: Plan }) {
  const step = planStep(plan), total = goods[plan.id], href = planHref({ plan: plan.id }), busy = opening === plan.id;
  // The whole row opens the card; the link inside is what the keyboard and a screen reader use.
  const open = (event: MouseEvent<HTMLLIElement>) => {
    if ((event.target as Element).closest("a,button") || !plainClick(event) || window.getSelection()?.toString()) return;
    event.currentTarget.querySelector<HTMLAnchorElement>(".cost-name")?.click();
  };
  const asked = (event: MouseEvent) => { if (plainClick(event)) onOpen(plan.id); };
  return <li className="cost-row plan-row" onClick={open} aria-busy={busy}>
    <span className="cost-what"><Link className="cost-name" href={href} prefetch={false} scroll={false} onClickCapture={asked}>{plan.name}</Link>
      <small>{[plan.version > 1 && `версия ${plan.version}`, total && (total.products ? productsText(total.products) : "товаров пока нет"), plan.forecast && `прогноз ${plan.forecast}`].filter(Boolean).join(" · ") || planState(plan)}{busy && " · открываем…"}</small></span>
    <time className="cost-day" dateTime={plan.createdAt}>{dayText(plan.createdAt)}</time>
    <b className="cost-sum">{total?.products ? piecesText(total.pieces) : ""}</b>
    <span className="cost-step">{step && mine[step]
      // Every step is a decision on the quantities: the button opens them, the decision is made in the card.
      ? <Link className="todo-action" href={href} prefetch={false} scroll={false} onClickCapture={asked}>{PLAN_STEPS[step].button}</Link>
      : <span className={`cost-state${plan.status === "ordered" ? " cost-ok" : ""}`}>{planState(plan)}</span>}</span>
  </li>;
}

function Supplier({ name, current, past, all, open, onToggle, ...shown }: Shown & { name: string; current: readonly Plan[]; past: readonly Plan[]; /** Found by the search: everything is shown, nothing folds. */ all: boolean; open: boolean; onToggle: () => void }) {
  const id = useId(), [earlier, setEarlier] = useState(false);
  const count = current.length + past.length;
  const head = <><span>{name}<small>{plansText(count)}</small></span><span className={current.length || all ? undefined : "cost-ok"}>{all ? "" : current.length ? `в работе: ${current.length}` : "✓ всё решено"}{!all && <span aria-hidden="true"> {open ? "▴" : "▾"}</span>}</span></>;
  // Nothing in work: a press on the supplier is asking for the past plans.
  const showPast = all || earlier || !current.length;
  return <section className="todo-list cost-group" aria-label={name}>
    {all ? <div className="todo-fold">{head}</div> : <button type="button" className="todo-fold" aria-expanded={open} aria-controls={id} onClick={onToggle}>{head}</button>}
    <div id={id} hidden={!open && !all}>{(open || all) && <>
      <ul>{[...current, ...(showPast ? past : [])].map(plan => <Row key={plan.id} plan={plan} {...shown}/>)}</ul>
      {!showPast && past.length > 0 && <div className="cost-foot"><span>Прошлые планы: {past.length}</span><button type="button" className="text-button" onClick={() => setEarlier(true)}>Показать</button></div>}
    </>}</div>
  </section>;
}

/** Purchase plans by supplier: what is in work is open at once, past plans and suppliers without work are folded; a plan
 *  opens its card on the right. The search also finds a plan by a product in it. */
export function PlanGroups({ plans, goods, mine, shown }: { plans: readonly Plan[]; goods: Shown["goods"]; mine: Shown["mine"]; /** What the address has open. */ shown: string }) {
  const [query, setQuery] = useState(""), [step, setStep] = useState<PlanStep | null>(null), [finished, setFinished] = useState(false);
  const [folds, setFolds] = useState<Readonly<Record<string, boolean>>>({});
  const [opening, setOpening] = useState<string | null>(null), [seen, setSeen] = useState(shown);
  if (seen !== shown) { setSeen(shown); setOpening(null); }
  // The browser's Back returns to a page kept in memory: nothing is being opened there.
  useEffect(() => {
    const clear = () => setOpening(null);
    window.addEventListener("pageshow", clear);
    return () => window.removeEventListener("pageshow", clear);
  }, []);
  if (!plans.length) return null;

  const searching = query.trim() !== "", picked = searching || step !== null;
  const found = picked ? findPlans(plans, goods, step, query) : plans, groups = planGroups(found);
  const waiting = groups.filter(group => group.current.length > 0), done = groups.filter(group => !group.current.length);
  const chips = planFilters(plans), inWork = plans.filter(plan => planStep(plan) !== null).length;
  const show = (group: (typeof groups)[number]) => {
    const open = folds[group.key] ?? group.current.length > 0;
    return <Supplier key={group.key} name={group.name} current={group.current} past={group.past} all={picked} open={open} onToggle={() => setFolds(now => ({ ...now, [group.key]: !open }))} goods={goods} mine={mine} opening={opening} onOpen={setOpening}/>;
  };
  const folded = !picked && done.length > 0 && (waiting.length > 0 || done.length > 3);

  return <div className="todo-docs cost-list">
    <div className="list-tools">
      <input type="search" className="todo-find" value={query} onChange={event => setQuery(event.target.value)} aria-label="Найти план" placeholder="План, поставщик или товар" autoComplete="off"/>
      {chips.map(item => <button type="button" className="list-chip" key={item.step} aria-pressed={step === item.step} onClick={() => setStep(now => now === item.step ? null : item.step)}>{item.label}: {item.count}</button>)}
    </div>
    <p className="journal-found" role="status">
      <span>{picked ? found.length ? `Найдено: ${plansText(found.length)}` : searching ? `По запросу «${query.trim()}» ничего не найдено` : "Таких планов нет"
        : inWork ? `${plansText(inWork)} ${plural(inWork, "ждёт", "ждут", "ждут")} решения` : "Все планы решены"}</span>
      {picked && <button type="button" className="text-button" onClick={() => { setQuery(""); setStep(null); }}>Показать все планы</button>}
    </p>
    {folded ? <>
      {waiting.map(show)}
      <div className="todo-list"><button type="button" className="todo-fold" aria-expanded={finished} onClick={() => setFinished(value => !value)}>
        <span>Без планов в работе: {done.length} {plural(done.length, "поставщик", "поставщика", "поставщиков")}</span><span aria-hidden="true">{finished ? "▴" : "▾"}</span></button></div>
      {finished && done.map(show)}
    </> : groups.map(show)}
  </div>;
}
