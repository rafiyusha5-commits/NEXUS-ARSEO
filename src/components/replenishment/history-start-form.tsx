import { setSalesHistoryStart } from "@/app/replenishment/stock/actions";
import { day, type CoverWindow } from "@/lib/replenishment/stock-cover";

// The date from which all the sales are in Nexus: open while it is not stated, folded once it is. The same inline
// form of a date, a reason and a button as moving an order's shipment (tests/ui/date-fields.browser.tsx).
export function HistoryStartForm({ window, back }: { window: CoverWindow; back: string }) {
  if (!window.can_set_history) return window.confirmed ? null
    : <p className="form-help">Дату указывает сотрудник с правом «Планы закупок: создание».</p>;
  const form = <form className="inline-action" action={setSalesHistoryStart}>
    <input type="hidden" name="back" value={back}/>
    <label>Все продажи в Nexus с<input name="complete_from" type="date" required max={window.as_of} defaultValue={window.complete_from ?? ""}/></label>
    <label>Основание<input name="reason" required minLength={3} maxLength={1000} placeholder="Например: с этой даты все заказы — в Nexus"/></label>
    <button className="secondary" type="submit">Сохранить дату</button>
  </form>;
  return window.confirmed
    ? <details className="order-reschedule"><summary>Изменить дату полной истории · сейчас {day(window.complete_from)}</summary>{form}</details>
    : form;
}
