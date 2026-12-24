import Link from "next/link";
import type { ReactNode } from "react";
import { DocumentSheet } from "@/components/documents/document-sheet";
import { SpreadForm } from "@/components/finance/spread-form";
import { PendingSubmitButton } from "@/components/pending-submit-button";
import { expenseStep, mayTake, moneyText } from "@/lib/finance/expense-groups";
import { expenseActions } from "@/lib/finance/expenses";
import { rateText } from "@/lib/finance/rates";
import { SPREAD_METHODS, type SpreadItem } from "@/lib/finance/spread";
import { dayText } from "@/lib/ui/format";

type Action = (data: FormData) => void | Promise<void>;
export type ExpenseDetail = {
  id: string; shipmentId: string | null; shipment: string | null; type: string; payee: string | null; amount: number; currency: string; date: string; planned: boolean;
  status: string; createdBy: string | null; notes: string | null; reason: string | null; /** Already spread over the goods, by currency. */ allocated: string[]; /** How it is spread: a method of SPREAD_METHODS or `manual`. */ method: string | null;
  /** For a sum in a foreign currency: the rate it was spread by, before that — the one Nexus will take; null — there is none for its date. */
  rate?: { rate: number; day: string; bank: boolean } | null;
  /** `hidden` — there is a document, but the viewer has no access to it. */
  document: { id: string; title: string; file: { id: string; name: string; mimeType: string } | null } | "hidden" | null;
};
export type ExpenseCardActions = { confirm: Action; allocate: Action; pay: Action; cancel: Action; reverse: Action };

/** An expense on the right: its document beside what was entered, the next step, and below — everything rare. After the
 *  step the next thing of the list opens (`next`, a key of a job). */
export function ExpenseCard({ expense, only, currencies, target, permissions, userId, actions, ratesHref, items = null, next = "" }: {
  expense: ExpenseDetail; /** The list under the card shows one shipment only. */ only: string | null; currencies: readonly { id: string; code: string }[]; /** The usual currency of the landed cost. */ target: string;
  permissions: ReadonlySet<string>; userId: string; actions: ExpenseCardActions; /** The rates on the day of the expense; closing them returns here. */ ratesHref?: string;
  /** What it is spread over; null — not read or not for the viewer. */ items?: readonly SpreadItem[] | null; next?: string;
}) {
  const step = expenseStep(expense), mine = step !== null && mayTake(step, permissions);
  const can = expenseActions({ status: expense.status, isPlanned: expense.planned, createdBy: expense.createdBy, userId, permissions });
  const spread = expense.shipmentId !== null && mayTake("allocate", permissions);
  const again = spread && can.allocate && step !== "allocate";
  const exact = expense.shipmentId !== null && !expense.planned && permissions.has("costing.calculate") && (can.allocate || (expense.status === "draft" && permissions.has("finance.confirm")));
  // The answer comes back to this card, over the same list.
  const place = <><input type="hidden" name="p_expense_id" value={expense.id}/><input type="hidden" name="at_expense" value={expense.id}/>{only && <input type="hidden" name="at_shipment" value={only}/>}</>;
  const further = <>{place}{next && <input type="hidden" name="at_next" value={next}/>}</>;
  const tenge = expense.currency === "KZT" ? expense.amount : expense.rate ? Math.round(expense.amount * expense.rate.rate * 100) / 100 : null;
  const way = SPREAD_METHODS.find(item => item.code === expense.method), spreadText = way ? way.label.toLowerCase() : expense.method === "manual" ? "точными суммами" : null;
  const values: [string, ReactNode][] = [
    ["Поставка", expense.shipmentId ? <Link href={`/shipments/${expense.shipmentId}`} prefetch={false}>{expense.shipment}</Link> : "без поставки"],
    ["Получатель", expense.payee ?? "не указан"], ["Сумма", moneyText(expense.amount, expense.currency)], ["Дата", dayText(expense.date)],
    ...(expense.allocated.length ? [["Распределено", `${expense.allocated.join(" + ")}${spreadText ? `, ${spreadText}` : ""}`] as [string, ReactNode]] : []),
    ...(expense.notes ? [["Примечание", expense.notes] as [string, ReactNode]] : []),
    ...(expense.reason ? [[expense.status === "reversed" ? "Причина сторнирования" : "Причина отмены", expense.reason] as [string, ReactNode]] : []),
  ];
  return <div className="doc-two">
    {expense.document === null ? <div className="doc-sheet doc-sheet-none"><p>К расходу не приложен документ. Сверьте сумму по бумаге.</p></div>
      : expense.document === "hidden" ? <div className="doc-sheet doc-sheet-none"><p>Документ есть, но у вас нет доступа к нему.</p></div>
      : <DocumentSheet documentId={expense.document.id} file={expense.document.file} title={expense.document.title}/>}
    <div className="doc-side cost-card">
      <dl className="cost-values">{values.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
      {expense.document && expense.document !== "hidden" && <p><Link href={`/documents/${expense.document.id}`} prefetch={false}>Карточка документа</Link></p>}
      {expense.rate && ratesHref && <Link className="rate-sum" href={ratesHref} prefetch={false} scroll={false}><span>{moneyText(expense.amount, expense.currency)} × {rateText(expense.rate.rate)}</span><b>= {moneyText(Math.round(expense.amount * expense.rate.rate * 100) / 100, "KZT")}</b>
        <small>Курс {expense.rate.bank ? "банка" : "Нацбанка"} за {dayText(expense.rate.day)}{expense.rate.day === expense.date.slice(0, 10) ? ", день расхода" : ", ближайший не позже дня расхода"} <span aria-hidden="true">›</span></small></Link>}
      {expense.rate === null && ratesHref && <p className="rate-none"><span className="warning-text">Курса на {dayText(expense.date)} в Nexus нет: пока его нет, расход не распределить.</span> <Link href={ratesHref} prefetch={false} scroll={false}>Курсы валют</Link></p>}
      {step === "confirm" && mine && <form action={actions.confirm} className="cost-act">{further}<PendingSubmitButton className="primary" pendingText="Сохраняем…">Подтвердить</PendingSubmitButton></form>}
      {step === "allocate" && mine && <SpreadForm action={actions.allocate} place={further} currencies={currencies} target={target} total={tenge} items={items} method={null} button="Распределить" pendingText="Распределяем…"/>}
      {step === "pay" && mine && <><p className="form-help">Nexus запишет оплату сегодняшним числом. Денег он не переводит.</p>
        <form action={actions.pay} className="cost-act">{further}<PendingSubmitButton className="primary" pendingText="Сохраняем…">Отметить оплату</PendingSubmitButton></form></>}
      {expense.status === "paid" && !expense.planned && <p className="todo-done cost-done">✓ {expense.allocated.length ? "Распределён и оплачен" : "Оплачен"}</p>}
      {expense.planned && step === null && expense.reason === null && <p className="form-help">Это план: он только сравнивается с фактическими расходами и в себестоимость не входит.</p>}
      {step !== null && !mine && <p className="form-help">Следующий шаг делает сотрудник с правом {step === "confirm" ? "подтверждать расходы" : step === "pay" ? "отмечать оплату" : "рассчитывать себестоимость"}.</p>}
      {(again || exact || can.cancel || can.reverse) && <div>
        {again && <details className="docs-collapse"><summary>Распределить заново</summary><SpreadForm quiet action={actions.allocate} place={place} currencies={currencies} target={target} total={tenge} items={items} method={way?.code ?? null} button="Пересчитать" pendingText="Распределяем…"/></details>}
        {can.cancel && <details className="docs-collapse"><summary>Отменить расход</summary><form action={actions.cancel} className="doc-form">{place}
          <label className="doc-form-full">Причина отмены<input name="reason" required maxLength={500}/></label><PendingSubmitButton className="secondary compact" pendingText="Отменяем…">Отменить расход</PendingSubmitButton></form></details>}
        {can.reverse && <details className="docs-collapse"><summary>Сторнировать оплаченный расход</summary><form action={actions.reverse} className="doc-form">{place}
          <label className="doc-form-full">Причина сторнирования<input name="reason" required maxLength={500}/></label><PendingSubmitButton className="secondary compact" pendingText="Сторнируем…">Сторнировать</PendingSubmitButton></form></details>}
        {exact && <p className="cost-exact"><a href={`/finance/expenses/${expense.id}/allocation`}>Точные суммы и история</a></p>}
      </div>}
    </div>
  </div>;
}
