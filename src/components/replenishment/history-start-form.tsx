import { setSalesHistoryStart } from "@/app/replenishment/stock/actions";
import type { CoverWindow } from "@/lib/replenishment/stock-cover";

// The date from which all the sales are in Nexus: open while it is not stated, folded once it is.
export function HistoryStartForm({ window, back }: { window: CoverWindow; back: string }) {
  if (!window.can_set_history) return window.confirmed ? null
    : <p className="form-help">Дату указывает сотрудник с правом «Планы закупок: создание».</p>;
  const form = <form className="catalog-filters" action={setSalesHistoryStart}>
    <input type="hidden" name="back" value={back}/>
    <label>Все продажи в Nexus с<input type="date" name="complete_from" required max={window.as_of} defaultValue={window.complete_from ?? ""}/></label>
    <label className="catalog-search">Основание<input name="reason" required minLength={3} maxLength={1000} placeholder="Например: с этой даты все заказы оформляются в Nexus"/></label>
    <button className="primary" type="submit">Сохранить дату</button>
  </form>;
  return window.confirmed ? <details><summary>Изменить дату полной истории</summary>{form}</details> : form;
}
