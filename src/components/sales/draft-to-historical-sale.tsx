import { PendingSubmitButton } from "@/components/pending-submit-button";
import { convertDraftToHistoricalSale } from "@/app/sales/actions";

// An ordinary draft whose goods already left: conducted on its own date (202612070100), the order is not re-created.
export function DraftToHistoricalSale({ saleId, plannedDate, plannedLabel, requestId }: {
  saleId: string; plannedDate: string; plannedLabel: string; requestId: string;
}) {
  return <details className="order-reschedule" open>
    <summary>Провести задним числом · отгрузка {plannedLabel} · только администратор</summary>
    <p className="form-help">Для черновика, товар по которому уже уехал. Отгрузка будет проведена датой {plannedLabel}: на неё
      считаются долг клиента и ОСГ, дата заказа станет той же. Номер, товары и цены сохранятся. После этого зарезервируйте
      товар, подтвердите и отгрузите заказ — партии, полученные позже {plannedLabel}, не подойдут. Если дата неверна, сначала
      исправьте её ниже.</p>
    <form action={convertDraftToHistoricalSale} className="inline-action">
      <input type="hidden" name="sale_id" value={saleId}/>
      <input type="hidden" name="request_id" value={requestId}/>
      <input type="hidden" name="expected_date" value={plannedDate}/>
      <label>Документ-основание<input name="reference" required maxLength={200} placeholder="Накладная, её номер и дата"/></label>
      <label>Причина<input name="reason" required maxLength={500} placeholder="Почему отгрузка не проведена вовремя"/></label>
      <PendingSubmitButton pendingText="Проводим…" className="primary" type="submit">Провести задним числом</PendingSubmitButton>
    </form>
  </details>;
}
