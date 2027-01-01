import Link from "next/link";
import type { ReactNode } from "react";
import { DocumentSheet } from "@/components/documents/document-sheet";
import { PendingSubmitButton } from "@/components/pending-submit-button";
import type { Declaration } from "@/lib/finance/cost-cards";
import { expensesCount, moneyText, type CostState } from "@/lib/finance/expense-groups";
import { EXPENSE_STATUS_LABELS, describeGoodsRate, describePlanComparison, isPreliminaryCalculation, planComparison } from "@/lib/finance/expenses";
import { BIG_CHANGE, unitChange } from "@/lib/finance/spread";
import { currencySign, dayText } from "@/lib/ui/format";

type Action = (data: FormData) => void | Promise<void>;
export type CostItem = { id: string; sku: string; name: string; quantity: number; costQuantity: number | null; costQuantityBasis: string | null; goods: number; expenses: number; unit: number; /** The last approved cost of a unit in another shipment. */ before: number | null;
  goods_rate: number | string | null; goods_rate_date: string | null; goods_rate_basis: string | null };
export type Calculation = { id: string; version: number; status: string; currency: string; calculatedAt: string; goods: number; expenses: number; total: number;
  planned: number | string | null; plannedWithoutRate: number | null; /** Expenses cancelled or reversed after it. */ withdrawn: number; items: CostItem[] };

const STATUS: Record<string, string> = { ...EXPENSE_STATUS_LABELS, approved: "Утверждён", superseded: "Заменён" };
const BASIS: Record<string, string> = { shipped: " по отгрузке поставщика", confirmed: " по подтверждённой закупке", ordered: " по заказу" };
const count = (value: number, digits = 0) => value.toLocaleString("ru-RU", { maximumFractionDigits: digits });
const unitText = (value: number, currency: string) => `${value.toLocaleString("ru-RU", { minimumFractionDigits: 2, maximumFractionDigits: value < 100 ? 4 : 2 })}\u00a0${currencySign(currency)}`;

/** The rate the goods were converted by, when it is one for all of them. */
function goodsRate(items: readonly CostItem[]): string | null {
  const rates = new Set(items.map(describeGoodsRate));
  return rates.size === 1 ? [...rates][0] : rates.size ? "курсы разные, они указаны по товарам ниже" : null;
}

/** Every number of a calculation, product by product: for a check and for the earlier versions. */
const Details = ({ version }: { version: Calculation }) => <ul className="cost-items">{version.items.map(item => { const rate = describeGoodsRate(item); return <li key={item.id}>
  <span><b>{item.name}</b><small>{item.sku} · {count(item.quantity, 3)} ед. по приёмке или карточке, расчёт на {count(item.costQuantity ?? item.quantity, 3)} ед.{BASIS[item.costQuantityBasis ?? ""] ?? ""}</small>
    <small>закупка {moneyText(item.goods, version.currency)}{rate ? ` (${rate})` : ""} · расходы {moneyText(item.expenses, version.currency)}</small></span>
  <span className="cost-unit"><b>{unitText(item.unit, version.currency)}</b><small>за единицу</small></span></li>; })}</ul>;

function Bars({ parts, currency }: { parts: readonly { name: string; sum: number }[]; currency: string }) {
  const largest = Math.max(...parts.map(part => part.sum), 0);
  return <ul className="spread-parts">{parts.map(part => <li key={part.name}><span>{part.name}</span><b>{moneyText(part.sum, currency)}</b><i aria-hidden="true" style={{ width: `${largest > 0 ? part.sum / largest * 100 : 0}%` }}/></li>)}</ul>;
}

/** The latest calculation as a document is checked: what it is made of, and each product against the last time. */
function Latest({ version, parts }: { version: Calculation; parts: readonly { name: string; sum: number }[] | null }) {
  const share = version.total > 0 ? version.goods / version.total * 100 : 0, rate = goodsRate(version.items);
  const plan = planComparison({ expenses_total: version.expenses, planned_expenses_total: version.planned, planned_expenses_without_rate: version.plannedWithoutRate });
  const compared = version.items.some(item => item.before !== null);
  return <>
    <p className="cost-total"><span>Себестоимость поставки</span><b>{moneyText(version.total, version.currency)}</b></p>
    <div className="cost-stack" role="img" aria-label={`Товар ${count(share)} %, расходы ${count(100 - share)} %`}><i style={{ flexGrow: share }}/><i style={{ flexGrow: 100 - share }}/></div>
    <ul className="cost-legend">
      <li><i aria-hidden="true"/><span>Товар</span><b>{moneyText(version.goods, version.currency)}</b>{rate && <small>{rate}</small>}</li>
      <li><i aria-hidden="true"/><span>Расходы</span><b>{moneyText(version.expenses, version.currency)}</b><small>{version.goods > 0 && `${count(version.expenses / version.goods * 100, 1)} % к цене товара`}{plan && `${version.goods > 0 ? " · " : ""}${describePlanComparison(plan, currencySign(version.currency))}`}</small></li></ul>
    {parts && parts.length > 0 && <details className="docs-collapse"><summary>Из чего сложились расходы</summary><Bars parts={parts} currency={version.currency}/></details>}
    <h3>Себестоимость одной штуки</h3>
    <table className="cost-units"><thead><tr><th scope="col">Товар</th><th scope="col">Было</th><th scope="col">Стало</th></tr></thead><tbody>{version.items.map(item => {
      const change = unitChange(item.unit, item.before);
      return <tr key={item.id} className={change?.big ? "is-big" : undefined}><th scope="row">{item.name}<small>{item.sku} · {count(item.costQuantity ?? item.quantity, 3)} ед.</small></th>
        <td>{item.before === null ? "—" : unitText(item.before, version.currency)}</td>
        <td><b>{unitText(item.unit, version.currency)}</b>{change && <small>{change.percent === 0 ? "без изменений" : `${change.percent > 0 ? "+" : "−"}${count(Math.abs(change.percent), 1)} %`}{change.big && ", проверьте"}</small>}</td></tr>; })}</tbody></table>
    <p className="form-help">{compared ? `«Было» — прошлая утверждённая себестоимость этого товара за год. При изменении на ${BIG_CHANGE} % и больше стоит «проверьте».` : "Прошлой утверждённой себестоимости этих товаров за год нет, сравнить не с чем."}</p>
    <details className="docs-collapse"><summary>Подробно по товарам</summary><Details version={version}/></details>
  </>;
}

/** The landed cost of a shipment, checked like a document: the customs declaration on the left, the calculation on the
 *  right, one button at the end (owner decision 23.12.2026). The earlier versions and a new calculation are folded. */
export function CostCard({ shipmentId, shipments, only, currencies, target, state, versions, parts = null, declarations = [], may, calculate, approve, next = "" }: {
  /** null — the shipment is chosen in the form. */ shipmentId: string | null; shipments: readonly { id: string; label: string }[]; only: string | null;
  currencies: readonly { id: string; code: string }[]; target: string; /** What it waits for; null — nothing is known of it yet. */ state: CostState | null; /** The latest first. */ versions: readonly Calculation[];
  /** The expenses of the latest version by kind; null — cannot be told. */ parts?: readonly { name: string; sum: number }[] | null; declarations?: readonly Declaration[];
  may: { calculate: boolean; approve: boolean }; calculate: Action; approve: Action; /** What opens after the approval. */ next?: string;
}) {
  const place = <>{shipmentId ? <input type="hidden" name="at_cost" value={shipmentId}/> : <input type="hidden" name="at_panel" value="cost"/>}{only && <input type="hidden" name="at_shipment" value={only}/>}</>;
  const calculation = (button: string, quiet: boolean) => <form action={calculate} className="spread-form">{place}
    {shipmentId ? <input type="hidden" name="shipment_id" value={shipmentId}/> : <label>Поставка<select name="shipment_id" required defaultValue=""><option value="" disabled>Выберите поставку</option>
      {shipments.map(shipment => <option key={shipment.id} value={shipment.id}>{shipment.label}</option>)}</select></label>}
    <div className="cost-act"><PendingSubmitButton className={quiet ? "secondary" : "primary"} pendingText="Считаем…">{button}</PendingSubmitButton></div>
    <details className="docs-collapse"><summary>Другая валюта себестоимости</summary><label className="spread-currency">Валюта<select name="target_currency_id" required defaultValue={target}>{currencies.map(currency => <option key={currency.id} value={currency.id}>{currency.code}</option>)}</select></label></details></form>;
  if (!shipmentId) return <div className="doc-side cost-card">{may.calculate && calculation("Рассчитать себестоимость", false)}
    <p className="form-help">В себестоимость входят только фактические расходы. Товар, который не пришёл, в расчёт не входит.</p></div>;

  const [latest, ...earlier] = versions, kind = state?.kind ?? "ready", draft = latest?.status === "draft";
  const preliminary = latest !== undefined && draft && isPreliminaryCalculation(latest.items), undated = declarations.find(item => !item.date);
  const outdated = kind === "stale" || (latest?.withdrawn ?? 0) > 0;
  let action: ReactNode = null;
  if (kind === "wait") action = <p className="form-help warning-text">Сначала распределите ещё {expensesCount(state?.kind === "wait" ? state.count : 0)}: без них себестоимость не посчитать.</p>;
  else if (!latest || kind === "ready" || outdated) action = <>{outdated && <p className="form-help warning-text">После расчёта расходы изменились: нужен новый.</p>}{may.calculate ? calculation(latest ? "Рассчитать заново" : "Рассчитать себестоимость", false) : <p className="form-help">Считает сотрудник с правом рассчитывать себестоимость.</p>}</>;
  else if (draft && preliminary) action = <p className="form-help warning-text">Утвердить пока нельзя: закупка пересчитана по курсу на день расчёта. {undated ? <>Укажите дату <Link href={`/documents/${undated.id}`} prefetch={false}>в карточке декларации</Link> и рассчитайте заново.</>
    : declarations.length ? "Проверьте, что декларация с датой привязана к каждой машине, и рассчитайте заново." : "Загрузите таможенную декларацию с датой и рассчитайте заново."}</p>;
  else if (draft && may.approve) action = <form action={approve} className="cost-act"><input type="hidden" name="p_calculation_id" value={latest.id}/>{place}{next && <input type="hidden" name="at_next" value={next}/>}
    <PendingSubmitButton className="primary" pendingText="Утверждаем…">Всё верно, утвердить</PendingSubmitButton></form>;
  else if (draft) action = <p className="form-help">Утверждает сотрудник с правом утверждать себестоимость.</p>;
  else action = <p className="todo-done cost-done">✓ Утверждена и записана в партии</p>;

  const sheet = declarations.find(item => item.file) ?? declarations[0];
  return <div className="doc-two">
    <div className="cost-sheet">{sheet ? <DocumentSheet documentId={sheet.id} file={sheet.file} title={sheet.title}/> : <div className="doc-sheet doc-sheet-none"><p>Таможенной декларации у поставки нет. <Link href={`/shipments/${shipmentId}?tab=documents`} prefetch={false}>Документы поставки</Link></p></div>}
      {declarations.length > 0 && <ul className="cost-declarations">{declarations.map(item => <li key={item.id}><Link href={`/documents/${item.id}`} prefetch={false}>{item.number ? `Декларация ${item.number}` : item.title}</Link><small className={item.date ? undefined : "warning-text"}>{item.date ? `от ${dayText(item.date)}` : "без даты: курс по ней не берётся"}</small></li>)}</ul>}</div>
    <div className="doc-side cost-card">
      {latest && <Latest version={latest} parts={outdated ? null : parts}/>}
      {!latest && kind !== "wait" && <p className="form-help">Все расходы распределены. Nexus сложит цену товара и расходы и покажет, сколько стоит одна штука.</p>}
      {action}
      {(earlier.length > 0 || (latest && may.calculate && !outdated && kind !== "wait")) && <div>
        {latest && may.calculate && !outdated && kind !== "wait" && <details className="docs-collapse"><summary>Рассчитать новую версию</summary>{calculation("Рассчитать заново", true)}</details>}
        {earlier.length > 0 && <details className="docs-collapse"><summary>Прошлые версии: {earlier.length}</summary>{earlier.map(version => <details className="cost-version" key={version.id}>
          <summary><span><b>Версия {version.version}: {moneyText(version.total, version.currency)}</b><small>{STATUS[version.status] ?? version.status} · {dayText(version.calculatedAt)} · товар {moneyText(version.goods, version.currency)}, расходы {moneyText(version.expenses, version.currency)}</small></span></summary><Details version={version}/></details>)}</details>}
      </div>}
    </div>
  </div>;
}
