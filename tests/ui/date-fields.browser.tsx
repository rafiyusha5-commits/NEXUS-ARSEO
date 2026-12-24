import React from "react";
import { createRoot } from "react-dom/client";
import { PeriodFilter } from "../../src/components/period-filter";
import { ExpiryRegradePanel } from "../../src/components/inventory/expiry-regrade-panel";
import { PartialShipmentForm } from "../../src/components/sales/partial-shipment-form";

// Every kind of form that has a date field (owner decision of 01.12.2026: one look for all of them), with the markup of
// the screens it stands for. data-sources names the files whose date fields the kind covers: the browser test checks
// that every file of the application with a date field is named here, so a new kind cannot be left out.
const noop = () => {};
type Kind = { name: string; sources: string[]; body: React.ReactNode; wrap?: string };
const kinds: Kind[] = [
  { name: "Отчёт за период (вариант B)", sources: ["src/components/period-filter.tsx", "src/app/analytics/losses/page.tsx", "src/app/analytics/profitability/page.tsx",
    "src/app/trade-spend/page.tsx", "src/app/analytics/assortment/page.tsx"],
    body: <PeriodFilter action="/analytics/losses" from="2026-11-01" to="2026-11-30" today="2026-12-01" keep={{ view: "period", group: "reason" }}/> },
  { name: "Форма в строку: дата и кнопка", sources: ["src/app/sales/prices/page.tsx"],
    body: <form className="inline-action" onSubmit={event => event.preventDefault()}><input type="hidden" name="tab" value="list"/>
      <label>На дату<input type="date" name="date" defaultValue="2026-12-01"/></label><button className="ghost" type="submit">Показать</button></form> },
  { name: "Форма в строку: дата, причина и кнопка", sources: ["src/app/sales/[id]/page.tsx", "src/components/sales/admin-order-date-correction.tsx",
    "src/components/replenishment/history-start-form.tsx"],
    body: <details className="order-reschedule" open><summary>Перенести отгрузку · сейчас 05.12.2026</summary>
      <form className="inline-action" onSubmit={event => event.preventDefault()}><label>Новая дата<input name="planned_shipment_date" type="date" required/></label>
        <label>Причина<input name="reason" required placeholder="Почему переносится отгрузка"/></label><button className="secondary" type="submit">Перенести</button></form></details> },
  { name: "Отгрузить не весь заказ: когда довезём остаток", sources: ["src/components/sales/partial-shipment-form.tsx"],
    body: <PartialShipmentForm saleId="s1" today="2026-12-01" action={async () => {}}
      lines={[{ itemId: "i1", sku: "ТЕСТ-001", name: "Конфеты шоколадные, 500 г", uom: "box", quantity: 100, available: 80 }]}/> },
  { name: "Справочная форма", sources: ["src/components/inventory/expiry-regrade-panel.tsx", "src/components/sales/customer-price-conditions.tsx",
    "src/components/sales/historical-sale-form.tsx", "src/components/finance/opening-balance-import.tsx", "src/components/finance/shipment-expenses-panel.tsx", "src/app/sales/page.tsx", "src/app/finance/cash/page.tsx",
    "src/app/finance/page.tsx", "src/components/finance/rate-forms.tsx", "src/components/finance/rates-panel.tsx", "src/app/finance/receivables/[id]/page.tsx", "src/app/finance/payables/[payee]/page.tsx", "src/components/replenishment/plan-card.tsx", "src/components/replenishment/plan-line-form.tsx",
    "src/app/counterparties/[id]/page.tsx", "src/app/inventory/movements/page.tsx", "src/app/forecasts/page.tsx", "src/app/commercial-programs/page.tsx",
    "src/app/portal/documents/page.tsx", "src/app/trade-spend/page.tsx"],
    body: <ExpiryRegradePanel batchId="b1" expiry="2027-11-30" data={{ can_regrade: true, regrades: [] }} regradeAction={noop} cancelAction={noop}
      balances={[{ id: "bal1", warehouse: "ALM", location: "A-01-03", uom: "piece", on_hand: 1200, reserved: 400 }]}/> },
  { name: "Документ", sources: ["src/components/documents/document-requisites.tsx", "src/components/sales/price-card.tsx", "src/components/listing-card-create-form.tsx",
    "src/components/listing-card-edit-form.tsx", "src/app/tasks/page.tsx"],
    body: <form className="doc-form" onSubmit={event => event.preventDefault()}><label>Название<input name="title" defaultValue="Сертификат соответствия"/></label>
      <label>Дата документа<input name="document_date" type="date" defaultValue="2026-11-28"/></label><label>Срок действия<input name="valid_until" type="date"/></label>
      <label>Срок (время Казахстана)<input type="datetime-local" name="due_at" defaultValue="2026-12-03T10:00"/></label></form> },
  { name: "Задача: срок", sources: ["src/app/tasks/page.tsx"],
    body: <form className="doc-subform" onSubmit={event => event.preventDefault()}><label>Срок (время Казахстана)<input type="datetime-local" name="due_at" defaultValue="2026-12-03T10:00"/></label>
      <label>Комментарий<input name="comment"/></label><button className="ghost" type="submit">Сохранить</button></form> },
  { name: "Новая поставка", sources: ["src/app/shipments/page.tsx", "src/app/shipments/from-drive/page.tsx"],
    body: <form className="shipment-form" onSubmit={event => event.preventDefault()}><label>Поставщик<select><option>Yilmaz</option></select></label>
      <label>Готовность товара<input name="planned_ready_date" type="date"/></label><label>Прибытие в Казахстан<input name="planned_arrival_date" type="date"/></label>
      <button className="primary" type="submit">Создать</button></form> },
  { name: "Автомобиль поставки", sources: ["src/components/shipments/shipment-transports-panel.tsx"],
    body: <form className="shipment-subform transport-subform transport-fields" onSubmit={event => event.preventDefault()}><label>Водитель<input name="driver_name"/></label>
      <label>План загрузки<input name="planned_loading_date" type="date"/></label><label>План прибытия<input name="planned_arrival_date" type="date"/></label>
      <label>Температура<input name="temperature_setpoint" placeholder="+15…+25 °C"/></label><button className="primary" type="submit">Добавить автомобиль</button></form> },
  { name: "Приход на склад", sources: ["src/app/inventory/page.tsx"],
    body: <form className="inventory-form" onSubmit={event => event.preventDefault()}><label>Номер партии<input name="batch_number"/></label>
      <label>Дата производства<input name="manufacture_date" type="date"/></label><label>Срок годности<input name="expiry_date" type="date" required/></label></form> },
  { name: "Приёмка автомобиля", sources: ["src/components/shipments/receiving-item.tsx"],
    body: <div className="receiving-item"><div className="receiving-item-grid"><label>Номер партии<input name="batch_number"/></label>
      <label>Дата производства<input name="manufacture_date" type="date"/></label><label>Срок годности<input name="expiry_date" type="date"/></label></div></div> },
  { name: "Фактические даты поставки", sources: ["src/components/shipments/shipment-actual-dates-panel.tsx"],
    body: <form className="actual-dates-form" onSubmit={event => event.preventDefault()}><fieldset><legend>Этапы</legend><div className="table-wrap"><table className="data-table">
      <thead><tr><th>Этап</th><th>Начало</th><th>Завершение</th></tr></thead>
      <tbody><tr><td>Таможня</td><td><input type="date" name="started" defaultValue="2026-11-20" aria-label="Начало: Таможня"/></td>
        <td><input type="date" name="completed" aria-label="Завершение: Таможня"/></td></tr></tbody></table></div></fieldset></form> },
  { name: "Наклейки партий заранее", sources: ["src/components/shipments/expected-batches-view.tsx"],
    body: <form className="reference-form" onSubmit={event => event.preventDefault()}><label>Номер партии<input name="batch_number"/></label>
      <label>Годен до<input name="expiry_date" type="date"/></label><label>Произведён<input name="manufacture_date" type="date"/></label>
      <label>Количество, шт.<input name="quantity" inputMode="decimal"/></label><button className="primary" type="submit">Добавить партию</button></form> },
  { name: "Календарь: веха", sources: ["src/app/calendar/page.tsx"],
    body: <form className="calendar-milestone-form" onSubmit={event => event.preventDefault()}><label>Тип<select><option>Проверка</option></select></label>
      <label>Плановая дата<input name="planned_at" type="datetime-local" required/></label><button className="primary" type="submit">Добавить</button></form> },
  { name: "Заказы из рабочей книги", sources: ["src/app/shipments/[id]/workbook/phase2.tsx"],
    body: <form className="compact-list" onSubmit={event => event.preventDefault()}><div className="form-grid"><strong>Покупатель 1</strong>
      <label className="check-label"><input type="checkbox" name="order" defaultChecked/> Создать (12 строк)</label>
      <label>Клиент<select><option>ТОО «Ритейл»</option></select></label><label>Валюта<select><option>KZT</option></select></label>
      <label>Плановая отгрузка<input type="date" name="date:1" defaultValue="2026-12-05"/></label></div></form> },
  { name: "Автозаказ: срок и прибытие", sources: ["src/components/replenishment-workspace.tsx"], wrap: "replenishment-workspace",
    body: <form className="replenishment-form" onSubmit={event => event.preventDefault()}><label>Подтверждённый срок годности<input name="expiry" type="date"/></label>
      <label>Прибытие в город Казахстана<input name="arrival" type="date" defaultValue="2026-12-20"/></label></form> },
  { name: "Действие в строке таблицы: дата и кнопка", sources: ["src/app/trade-spend/page.tsx"],
    body: <div className="import-table-wrap"><table className="import-table"><tbody><tr><td>Ретро-бонус · 5 % · ежемесячно</td><td><div className="trade-actions">
      <form className="inline-form" onSubmit={event => event.preventDefault()}><input type="date" name="valid_to" required aria-label="Действует по"/>
        <button className="ghost" type="submit">Закрыть датой</button></form>
      <form className="inline-form" onSubmit={event => event.preventDefault()}><input type="date" name="paid_on" defaultValue="2026-12-01" aria-label="Дата оплаты"/>
        <input name="payment_reference" placeholder="№ платёжки" aria-label="Номер платёжного поручения"/><button className="ghost" type="submit">Оплачено</button></form>
    </div></td></tr></tbody></table></div> },
  { name: "Строка акта сети: вид, сеть, период и промо", sources: ["src/app/trade-spend/trade-acts-panel.tsx"],
    body: <form onSubmit={event => event.preventDefault()}><div className="import-table-wrap"><table className="import-table">
      <thead><tr><th>Строка акта</th><th>Сумма с НДС</th><th>Вид</th><th>Сеть</th><th>Период</th><th>Промо</th></tr></thead>
      <tbody><tr><td>1. Ретро бонус - февраль, ТОО «Сеть Альфа»</td><td>1 000,00<br/><small>НДС 137,93</small></td>
        <td><select name="kind_1" aria-label="Вид выплаты" defaultValue="retro_bonus"><option value="retro_bonus">Ретро-бонус</option><option value="skip">Не создавать (уже внесено)</option></select></td>
        <td><select name="customer_1" aria-label="Сеть"><option>Сеть Альфа</option></select><br/><small>по названию в строке</small></td>
        <td><input type="date" name="start_1" defaultValue="2026-02-01" aria-label="Период с"/>
          <input type="date" name="end_1" defaultValue="2026-02-28" aria-label="Период по"/></td>
        <td><select name="program_1" aria-label="Промо"><option value="">Не относится к промо</option></select></td></tr></tbody>
    </table></div><button className="primary" type="submit">Создать черновики выплат</button></form> },
  { name: "Файл к заказу покупателя", sources: ["src/components/related/sale-document-upload.tsx"],
    body: <form className="related-upload" onSubmit={event => event.preventDefault()}><label>Вид документа<select name="document_type_id"><option>Накладная</option></select></label>
      <label>Номер<input name="document_number" placeholder="необязательно"/></label><label>Дата документа<input name="document_date" type="date" defaultValue="2026-12-01"/></label>
      <label className="related-upload-file">Файл<input name="file" type="file"/></label><label className="related-upload-note">Примечание<input name="note" placeholder="необязательно"/></label>
      <button className="primary" type="submit">Прикрепить к заказу</button><p className="form-help">Разрешены PDF и изображения.</p></form> },
  { name: "Расход по документу поставки", sources: ["src/components/finance/shipment-expenses-panel.tsx"],
    body: <div className="expense-proposals"><div className="expense-proposal"><form id="date-expense" onSubmit={event => event.preventDefault()}/>
      <span className="expense-proposal-doc"><a href="#">Договор-заявка № 7 от 02.12.2026</a></span>
      <label>Вид<select name="expense_type" form="date-expense"><option>Перевозка</option></select></label>
      <label>Получатель<select name="payee_counterparty_id" form="date-expense"><option>Тестовый перевозчик</option></select></label>
      <label>Сумма<input name="amount" type="number" form="date-expense" defaultValue="2600"/></label>
      <label>Валюта<select name="currency_id" form="date-expense"><option>EUR</option></select></label>
      <label>Дата<input name="incurred_at" type="date" form="date-expense" defaultValue="2026-12-02"/></label>
      <span className="expense-proposal-actions"><button className="primary compact" type="submit" form="date-expense">Создать расход</button>
        <form onSubmit={event => event.preventDefault()}><button className="ghost compact" type="submit">Не расход</button></form></span>
    </div></div> },
  { name: "Склад с телефона: приёмка", sources: ["src/components/mobile-receive-form.tsx"],
    body: <form className="mobile-form" onSubmit={event => event.preventDefault()}><label>Произведён<input name="manufacture_date" type="date"/></label>
      <label>Годен до<input name="expiry_date" type="date" defaultValue="2027-06-15"/></label></form> },
];

function Page() {
  return <main className="workspace admin-workspace" style={{ margin: 0, width: "100%" }}>
    <header className="topbar"><div><p className="eyebrow">Все поля дат</p><h1>Поля дат</h1></div></header>
    {kinds.map(kind => <section key={kind.name} className={`panel admin-section${kind.wrap ? ` ${kind.wrap}` : ""}`} data-kind={kind.name} data-sources={kind.sources.join(" ")}>
      <p className="eyebrow">{kind.name}</p>{kind.body}</section>)}
  </main>;
}
createRoot(document.getElementById("root")!).render(<Page/>);
