import { randomUUID } from "node:crypto";
import Link from "next/link";
import type { ReactNode } from "react";
import { AppSidebar } from "@/components/app-sidebar";
import { WorkflowHelp } from "@/components/workflow-help";
import { HistoryStartForm } from "@/components/replenishment/history-start-form";
import { SupplierOrderSettingsForm } from "@/components/replenishment/supplier-order-settings-form";
import { SupplierOrderView } from "@/components/replenishment/supplier-order-view";
import { requirePageUser } from "@/lib/auth/access";
import { effectiveSettings, orderLines, parseOrderParams, planHorizonDays, type SupplierList, type SupplierOrderReport } from "@/lib/replenishment/supplier-order";
import { day } from "@/lib/replenishment/stock-cover";
import { createPlanFromOrder } from "./actions";

// «Закупки → Заказ поставщику» (202612110200): what to order from one supplier. The database refuses without the rights
// of «Хватит ли товара»; the names of suppliers need «Поставщики: просмотр».
type Params = { supplier?: string; weeks?: string; cover?: string; error?: string; success?: string };
export default async function SupplierOrderPage({ searchParams }: { searchParams: Promise<Params> }) {
  const params = await searchParams;
  const { supplier, weeks, cover } = parseOrderParams(params);
  const { profile, roles, supabase, permissions } = await requirePageUser(["purchase_plans.create", "purchase_plans.update"] as const);
  const { data, error } = await supabase.rpc("supplier_order", { p_supplier_id: supplier || null, p_weeks: weeks });
  const query = new URLSearchParams({ ...(supplier ? { supplier } : {}), ...(weeks !== 8 ? { weeks: String(weeks) } : {}), ...(cover ? { cover: String(cover) } : {}) }).toString();
  const self = `/replenishment/order${query ? `?${query}` : ""}`;
  let body: ReactNode = null;
  if (!error && data && !supplier) {
    const list = data as SupplierList;
    body = <section className="panel admin-section"><div className="panel-heading"><div><p className="eyebrow">Шаг 1</p><h2>Выберите поставщика</h2></div><span className="page-count">{list.suppliers.length}</span></div>
      {list.suppliers.length ? <div className="import-table-wrap"><table className="import-table stock-cover-table"><thead><tr><th>Поставщик</th><th>Активных товаров</th></tr></thead>
        <tbody>{list.suppliers.map(s => <tr key={s.id}><td><Link href={`/replenishment/order?supplier=${s.id}`}>{s.name}</Link></td><td>{s.products}</td></tr>)}</tbody></table></div>
        : <p className="empty-state">Нет поставщиков с активными товарами или нет права «Поставщики: просмотр».</p>}</section>;
  } else if (!error && data) {
    const report = data as SupplierOrderReport;
    const settings = effectiveSettings(report, cover);
    const lines = orderLines(report, settings);
    body = <SupplierOrderView report={report} settings={settings} lines={lines}
      historyForm={report.confirmed ? null : <HistoryStartForm window={report} back={self}/>}
      recalcForm={<form className="catalog-filters" action="/replenishment/order">
        <input type="hidden" name="supplier" value={report.supplier.id}/>
        <label>Посчитать заказ на, дней продаж<input name="cover" type="number" min={1} max={365} step={1} inputMode="numeric" defaultValue={String(settings.coverDays)}/></label>
        <label>Средние продажи за<select name="weeks" defaultValue={String(weeks)}>{[4, 8, 13, 26].map(w => <option key={w} value={w}>{w} недель</option>)}</select></label>
        <button className="ghost" type="submit">Пересчитать</button></form>}
      settingsForm={report.can_edit ? <SupplierOrderSettingsForm supplierId={report.supplier.id} settings={effectiveSettings(report)} saved={!!report.settings} products={report.products}/> : null}
      plan={permissions["purchase_plans.create"] && permissions["purchase_plans.update"] ? { action: createPlanFromOrder, requestId: randomUUID(), supplierId: report.supplier.id,
        defaultName: `Заказ ${report.supplier.name ?? "поставщику"} от ${day(report.as_of)}`.slice(0, 160), horizonDays: planHorizonDays(settings) } : undefined}/>;
  }
  return <main className="app-shell"><AppSidebar profile={profile} roles={roles} active="supplier-order"/><section className="workspace admin-workspace">
    <header className="topbar"><div><p className="eyebrow">Закупки</p><h1>Заказ поставщику</h1></div>{supplier && <Link className="ghost button-link" href="/replenishment/order">Другой поставщик</Link>}</header>
    <WorkflowHelp section="supplier-order"/>
    {params.error && <div className="login-error admin-message">{params.error}</div>}
    {params.success && <div className="login-success admin-message">{params.success}</div>}
    {error && <div className="setup-notice">{/Поставщик не найден/.test(error.message ?? "") ? "Поставщик не найден." : "Раздел доступен с правами «Планы закупок: детализация», «Товары: просмотр», «Остатки: просмотр», «Заказы: просмотр» и «Поставки: просмотр»."}</div>}
    {body}
  </section></main>;
}
