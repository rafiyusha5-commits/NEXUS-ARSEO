import Link from "next/link";
import type { ReactNode } from "react";
import { DocumentSheet } from "@/components/documents/document-sheet";
import { PendingSubmitButton } from "@/components/pending-submit-button";
import { EXPENSE_TYPE_LABELS, expenseStep, mayTake, moneyText } from "@/lib/finance/expense-groups";
import { EXPENSE_STATUS_LABELS, expenseActions } from "@/lib/finance/expenses";
import { rateText } from "@/lib/finance/rates";
import { dayText } from "@/lib/ui/format";

type Action = (data: FormData) => void | Promise<void>;
export type ExpenseDetail = {
  id: string; shipmentId: string | null; shipment: string | null; type: string; payee: string | null; amount: number; currency: string; date: string; planned: boolean;
  status: string; createdBy: string | null; notes: string | null; reason: string | null; /** Already spread over the goods, by currency. */ allocated: string[];
  /** For a sum in a foreign currency: the rate it was spread by, before that — the one Nexus will take; null — there is none for its date. */
  rate?: { rate: number; day: string; bank: boolean } | null;
  /** `hidden` — there is a document, but the viewer has no access to it. */
  document: { id: string; title: string; file: { id: string; name: string; mimeType: string } | null } | "hidden" | null;
};
export type ExpenseCardActions = { confirm: Action; allocate: Action; pay: Action; cancel: Action; reverse: Action };

/** An expense on the right: its document beside what was entered, the next step, and below — everything rare. */
export function ExpenseCard({ expense, only, currencies, target, permissions, userId, actions, ratesHref }: {
  expense: ExpenseDetail; /** The list under the card shows one shipment only. */ only: string | null; currencies: readonly { id: string; code: string }[]; /** The usual currency of the landed cost. */ target: string;
  permissions: ReadonlySet<string>; userId: string; actions: ExpenseCardActions; /** The rates on the day of the expense; closing them returns here. */ ratesHref?: string;
}) {
  const step = expenseStep(expense), mine = step !== null && mayTake(step, permissions);
  const can = expenseActions({ status: expense.status, isPlanned: expense.planned, createdBy: expense.createdBy, userId, permissions });
  const spread = expense.shipmentId !== null && mayTake("allocate", permissions);
  const again = spread && can.allocate && step !== "allocate";
  const exact = expense.shipmentId !== null && !expense.planned && permissions.has("costing.calculate") && (can.allocate || (expense.status === "draft" && permissions.has("finance.confirm")));
  // The answer comes back to this card, over the same list.
  const place = <><input type="hidden" name="p_expense_id" value={expense.id}/><input type="hidden" name="at_expense" value={expense.id}/>{only && <input type="hidden" name="at_shipment" value={only}/>}</>;
  const spreading = (button: ReactNode) => <form action={actions.allocate} className="doc-form">{place}
    <label>Разделить между товарами<select name="method" defaultValue="by_quantity"><option value="by_quantity">По количеству</option><option value="by_weight">По весу</option><option value="by_volume">По объёму</option><option value="by_value">По стоимости</option></select></label>
    <label>Валюта себестоимости<select name="target_currency_id" defaultValue={target}>{currencies.map(currency => <option key={currency.id} value={currency.id}>{currency.code}</option>)}</select></label>
    {button}</form>;
  const values: [string, ReactNode][] = [
    ["Вид расхода", EXPENSE_TYPE_LABELS[expense.type] ?? expense.type],
    ["Поставка", expense.shipmentId ? <Link href={`/shipments/${expense.shipmentId}`} prefetch={false}>{expense.shipment}</Link> : "без поставки"],
    ["Получатель", expense.payee ?? "не указан"], ["Сумма", moneyText(expense.amount, expense.currency)], ["Дата", dayText(expense.date)],
    ["Состояние", `${EXPENSE_STATUS_LABELS[expense.status] ?? expense.status}${expense.planned ? ", план для сравнения" : ""}`],
    ...(expense.allocated.length ? [["Распределено", expense.allocated.join(" + ")] as [string, ReactNode]] : []),
    ...(expense.notes ? [["Примечание", expense.notes] as [string, ReactNode]] : []),
    ...(expense.reason ? [[expense.status === "reversed" ? "Причина сторнирования" : "Причина отмены", expense.reason] as [string, ReactNode]] : []),
  ];
  return <div className="doc-two">
    {expense.document === null ? <div className="doc-sheet doc-sheet-none"><p>К расходу не приложен документ.</p></div>
      : expense.document === "hidden" ? <div className="doc-sheet doc-sheet-none"><p>Документ есть, но у вас нет доступа к нему.</p></div>
      : <DocumentSheet documentId={expense.document.id} file={expense.document.file} title={expense.document.title}/>}
    <div className="doc-side cost-card">
      <dl className="cost-values">{values.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
      {expense.document && expense.document !== "hidden" && <p><Link href={`/documents/${expense.document.id}`} prefetch={false}>Карточка документа</Link></p>}
      {expense.rate && ratesHref && <Link className="rate-sum" href={ratesHref} prefetch={false} scroll={false}><span>{moneyText(expense.amount, expense.currency)} × {rateText(expense.rate.rate)}</span><b>= {moneyText(Math.round(expense.amount * expense.rate.rate * 100) / 100, "KZT")}</b>
        <small>Курс {expense.rate.bank ? "банка" : "Нацбанка"} за {dayText(expense.rate.day)}{expense.rate.day === expense.date.slice(0, 10) ? ", день расхода" : ", ближайший не позже дня расхода"} <span aria-hidden="true">›</span></small></Link>}
      {expense.rate === null && ratesHref && <p className="rate-none"><span className="warning-text">Курса на {dayText(expense.date)} в Nexus нет: пока его нет, расход не распределить.</span> <Link href={ratesHref} prefetch={false} scroll={false}>Курсы валют</Link></p>}
      {step === "confirm" && mine && <form action={actions.confirm}>{place}<PendingSubmitButton className="primary" pendingText="Сохраняем…">Подтвердить</PendingSubmitButton></form>}
      {step === "allocate" && mine && spreading(<PendingSubmitButton className="primary" pendingText="Распределяем…">Распределить</PendingSubmitButton>)}
      {step === "pay" && mine && <form action={actions.pay}>{place}<PendingSubmitButton className="primary" pendingText="Сохраняем…">Отметить оплату</PendingSubmitButton>
        <p className="form-help">Nexus запишет оплату сегодняшним числом. Денег он не переводит.</p></form>}
      {step !== null && !mine && <p className="form-help">Следующий шаг делает сотрудник с правом {step === "confirm" ? "подтверждать расходы" : step === "pay" ? "отмечать оплату" : "рассчитывать себестоимость"}.</p>}
      {(again || exact || can.cancel || can.reverse) && <div>
        {again && <details className="docs-collapse"><summary>Распределить заново</summary>{spreading(<PendingSubmitButton className="secondary compact" pendingText="Распределяем…">Пересчитать</PendingSubmitButton>)}</details>}
        {can.cancel && <details className="docs-collapse"><summary>Отменить расход</summary><form action={actions.cancel} className="doc-form">{place}
          <label className="doc-form-full">Причина отмены<input name="reason" required maxLength={500}/></label><PendingSubmitButton className="secondary compact" pendingText="Отменяем…">Отменить расход</PendingSubmitButton></form></details>}
        {can.reverse && <details className="docs-collapse"><summary>Сторнировать оплаченный расход</summary><form action={actions.reverse} className="doc-form">{place}
          <label className="doc-form-full">Причина сторнирования<input name="reason" required maxLength={500}/></label><PendingSubmitButton className="secondary compact" pendingText="Сторнируем…">Сторнировать</PendingSubmitButton></form></details>}
        {exact && <p className="cost-exact"><a href={`/finance/expenses/${expense.id}/allocation`}>Точные суммы и история</a></p>}
      </div>}
    </div>
  </div>;
}
