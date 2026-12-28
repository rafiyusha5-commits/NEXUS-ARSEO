import type { ReactNode } from "react";
import { SupplierOrderTable, type PlanForm } from "@/components/replenishment/supplier-order-table";
import { businessToday } from "@/lib/dates/business-day";
import { day, windowText } from "@/lib/replenishment/stock-cover";
import type { OrderLine, OrderSettings, SupplierOrderReport } from "@/lib/replenishment/supplier-order";

// «Закупки → Заказ поставщику» (202612110200) for one supplier: the terms of the calculation, the order table. The
// forms (settings, the history date, the days of one calculation) are rendered by the page and passed in.
export function SupplierOrderView({ report, settings, lines, settingsForm, historyForm, recalcForm, plan }: {
  report: SupplierOrderReport; settings: OrderSettings; lines: OrderLine[]; settingsForm?: ReactNode; historyForm?: ReactNode; recalcForm?: ReactNode; plan?: PlanForm;
}) {
  const lead = settings.productionDays + settings.transitDays;
  return <>
    <section className="panel admin-section" aria-label="Условия расчёта">
      <div className="panel-heading"><div><p className="eyebrow">На {day(report.as_of)}</p><h2>{report.supplier.name ?? "Поставщик"}</h2></div></div>
      <p className="form-help">Всё приходит в {report.hub?.name ?? "главный склад"} и оттуда развозится по складам, поэтому заказ один на все склады.
        От заказа до прихода в {report.hub?.name ?? "главный склад"} — {lead} дн. (подготовка {settings.productionDays} + доставка и таможня {settings.transitDays}),
        дальше на склады — {settings.distributionDays} дн. Заказ на {settings.coverDays} дн. продаж; страховой запас — коэффициент {settings.serviceZ.toLocaleString("ru-RU")}
        {settings.minShelfPct > 0 ? `; партии с ОСГ ниже ${settings.minShelfPct.toLocaleString("ru-RU")} % не считаются` : ""}.</p>
      <p className={report.settings ? "form-help" : "setup-notice"}>{report.settings
        ? `Настройки сохранил(а) ${report.settings_by ?? "сотрудник"}${report.settings_at ? ` ${day(businessToday(new Date(report.settings_at)))}` : ""}: «${report.settings_reason}».`
        : "Настройки поставщика ещё не сохранены: ниже — предложения как в Автозаказе. Проверьте сроки и сохраните, тогда появятся рекомендации."}</p>
      <p className={report.confirmed ? "form-help" : "setup-notice"}>{windowText(report)}.{" "}
        {report.confirmed ? `Продажи в Nexus полные с ${day(report.complete_from)}.` : "Не указано, с какой даты в Nexus все продажи: без этого рекомендаций нет, иначе заказ будет занижен."}</p>
      {historyForm}
      {recalcForm}
      {settingsForm}
    </section>
    <section className="panel admin-section">
      <div className="panel-heading"><div><p className="eyebrow">Рекомендация и правка</p><h2>Заказ</h2></div><span className="page-count">{lines.length}</span></div>
      <p className="form-help">Нужно на период — больше из двух: средние продажи за срок до следующего прихода или открытые заказы, плюс страховой запас.
        Есть и придёт — свободный и зарезервированный запас без того, что не успеет продаться до конца срока, и приходы до конца периода. Количество можно править: итог в штуках, паллетах и машинах пересчитывается сразу.</p>
      <SupplierOrderTable lines={lines} warehouses={report.warehouses} plan={plan}/>
    </section>
  </>;
}
