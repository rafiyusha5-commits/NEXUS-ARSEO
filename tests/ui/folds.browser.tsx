import React, { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { AppSidebar } from "../../src/components/app-sidebar";
import { OperationTabs } from "../../src/components/operation-tabs";
import { Fold, KeyFigures } from "../../src/components/fold";
import { FoldControls } from "../../src/components/fold-controls";
import { ItemOrder, ItemTruck, itemFoldId } from "../../src/components/shipments/item-groups";
import { trucksOfLines } from "../../src/lib/shipments/order-codes";
import { ShipmentTransportsPanel, type PanelTransport } from "../../src/components/shipments/shipment-transports-panel";
import type { ShipmentLoadLine } from "../../src/lib/shipments/load-summary";
import { ExpiryRegradePanel } from "../../src/components/inventory/expiry-regrade-panel";
import { DashboardBoard } from "../../src/components/dashboard-board";
import { DASHBOARD_COOKIE, parseLayout, serializeLayout } from "../../src/lib/dashboard/layout";
import { otherExpiries, regradeSummary, type BatchRegrades } from "../../src/lib/inventory/expiry-regrade";
import { FOLDS_COOKIE, foldOpen, parseFolds, serializeFolds } from "../../src/lib/ui/folds";
import type { AccessProfile } from "../../src/lib/auth/access";
import "./shipment-actions.mock";
import { tiles } from "./dashboard-tiles";

// Folding blocks (design step 2) and the arranged dashboard (step 3) on real components, composed as the batch card
// (src/app/inventory/[id]/page.tsx) and the dashboard compose them. The page reads the remembered folds and the
// arrangement from the cookies here, as the server does there.
declare global { interface Window { submitted: Array<Array<[string, string]>> } }
window.submitted = [];
const record = (data: FormData) => { window.submitted.push([...data.entries()].map(([key, value]) => [key, String(value)])); };
// ?open=all opens every block (the contrast check of scripts/test-theme-ui.mjs measures what is inside).
const params = new URLSearchParams(location.search);
const cookie = (name: string) => document.cookie.split("; ").find(item => item.startsWith(`${name}=`))?.slice(name.length + 1);
const folds = params.get("open") === "all" ? new Map(["batch.main", "batch.status", "batch.regrades", "shipment.delivery.truck-4", ...[1, 2].flatMap(truck => [1, 2, 3, 4, 5, 6].map(order => `shipment.items.truck-${truck}.order-${order}`))].map(id => [id, true] as const)) : parseFolds(cookie(FOLDS_COOKIE));
const profile: AccessProfile = { id: "00000000-0000-4000-8000-000000000001", full_name: "Проверочный пользователь", job_title: null, locale: "ru", is_active: true,
  user_type: "employee", counterparty_id: null, phone: null };

const regrades: BatchRegrades = { can_regrade: true, regrades: [
  { id: "g2", number: "ПСР-000002", status: "posted", quantity: "120", uom: "piece", from_batch_id: "b1", from_expiry: "2027-11-30", to_batch_id: "b2", to_expiry: "2027-05-31",
    new_batch: false, warehouse: "Алматы", location: "A-01-03", reason: "Ещё 12 коробок со сроком 31.05.2027", created_by: "Синтетический кладовщик", created_at: "2026-11-28T15:10:00Z",
    cancelled_at: null, cancel_reason: null, direction: "out" },
  { id: "g1", number: "ПСР-000001", status: "cancelled", quantity: "10", uom: "piece", from_batch_id: "b1", from_expiry: "2027-11-30", to_batch_id: "b2", to_expiry: "2027-05-31",
    new_batch: true, warehouse: "Алматы", location: "A-01-03", reason: "Пересорт по сроку от поставщика", created_by: "Синтетический кладовщик", created_at: "2026-11-28T14:00:00Z",
    cancelled_at: "2026-11-28T14:05:00Z", cancel_reason: "Ошиблись коробкой", direction: "out" }] };
const facts: Array<[string, string]> = [["Товар", "Фундук ядро 13–15"], ["Артикул", "NUT-13"], ["Бренд", "Yilmaz"], ["Категория", "Орехи"], ["Номер партии", "2611-01-07"],
  ["Дата производства", "01.11.2026"], ["Срок годности", "30.11.2027"], ["Получено", "28.11.2026"], ["Себестоимость единицы", "12,5 EUR за шт."]];

function Batch() {
  const expiries = otherExpiries(regrades);
  return <main className="app-shell">
    <AppSidebar active="inventory" roles={[{ id: profile.id, code: "director", name: "Директор" }]} profile={profile}/>
    <section className="workspace admin-workspace">
      <header className="topbar"><div><p className="eyebrow">Карточка партии</p><h1>2611-01-07 · NUT-13</h1></div>
        <div className="topbar-actions"><span className="status batch-available">Доступна</span><a className="ghost button-link" href="#">К остаткам</a></div></header>
      <KeyFigures label="Ключевые цифры партии" items={[
        { label: "В наличии", value: "1 250" }, { label: "Доступно", value: "800" }, { label: "Резерв", value: "450", note: "активных резервов: 2" },
        { label: "Годен до", value: "30.11.2027", note: "365 дн. · ОСГ 70%" }, { label: "Мест", value: "2", note: "A-01-03, R-01" }]}/>
      <p className="fold-notice fold-notice-warning"><strong>Важно.</strong> Номер партии 2611-01-07 есть и со сроком до {expiries.join(", ")} (пересорт по сроку): при отборе сверяйте срок на коробке.</p>
      <OperationTabs ariaLabel="Разделы карточки партии" activeTab="main" defaultTab="main" tools={<FoldControls/>} tabs={[{ id: "main", label: "Основное" },
        { id: "balances", label: "Размещение", badge: 2 }, { id: "movements", label: "Движения", badge: 6 }, { id: "documents", label: "Документы", badge: 3 }]}>
        <>
          <Fold id="batch.main" defaultOpen open={foldOpen(folds, "batch.main", true)} eyebrow="Партия товара" title="Основные данные"
            summary="Фундук ядро 13–15 · Yilmaz · произведена 01.11.2026 · получена 28.11.2026">
            <div className="operation-facts">{facts.map(([key, value]) => <div key={key}><small>{key}</small><strong>{value}</strong></div>)}</div></Fold>
          <Fold id="batch.status" defaultOpen={false} open={foldOpen(folds, "batch.status", false)} eyebrow="Контроль качества" title="Состояние партии"
            summary="Доступна · не менялось">
            <div className="operation-facts"><div><small>Состояние</small><strong>Доступна</strong></div><div><small>Изменено</small><strong>не менялось</strong></div><div><small>Причина</small><strong>—</strong></div></div>
            <h3 className="fold-subtitle">Изменить состояние</h3>
            <form action={record} className="reference-form"><label>Новое состояние<select name="status" defaultValue="blocked"><option value="available">Доступна к отбору</option>
              <option value="blocked">Заблокирована</option></select></label><label className="wide-field">Причина<input name="reason"/></label><button className="primary" type="submit">Сохранить</button></form></Fold>
          <Fold id="batch.regrades" defaultOpen={false} open={foldOpen(folds, "batch.regrades", false)} eyebrow="Срок годности" title="Пересорт по сроку" summary={regradeSummary(regrades)}
            alert={<span className="status warning">есть и другой срок</span>}>
            <ExpiryRegradePanel bare batchId="b1" expiry="2027-11-30" data={regrades} regradeAction={record} cancelAction={record}
              balances={[{ id: "bal1", warehouse: "ALM", location: "A-01-03", uom: "piece", on_hand: 1200, reserved: 400 }, { id: "bal2", warehouse: "ALM", location: "R-01", uom: "piece", on_hand: 50, reserved: 50 }]}/></Fold>
        </>
        <div/><div/><div/>
      </OperationTabs>
    </section>
  </main>;
}

function Dashboard() {
  return <main className="app-shell">
    <AppSidebar active="dashboard" roles={[{ id: profile.id, code: "director", name: "Директор" }]} profile={profile}/>
    <section className="workspace executive-workspace">
      <header className="topbar"><div><p className="eyebrow">Руководителю · ноябрь 2026 г.</p><h1>Дашборд</h1></div>
        <div className="topbar-actions"><a className="ghost button-link" href="#">Сводка дня</a></div></header>
      <DashboardBoard tiles={tiles} layout={serializeLayout(parseLayout(cookie(DASHBOARD_COOKIE)))} folds={serializeFolds(folds)}/>
    </section>
  </main>;
}

// The positions of a shipment under trucks and orders, composed as the shipment card composes them (shipment-view.tsx).
const orderCodes = ["AB-50", "Cd-12", "Cd-13", "EF-11", "GH-06", "IJ-07"];
const transports = [{ id: "t1", sequence_no: 1, vehicle_plate: "TEST 001" }, { id: "t2", sequence_no: 2, vehicle_plate: null }];
const position = (id: string, shipment_transport_id: string | null, order_code: string | null, name: string, quantity: number, price: number) =>
  ({ id, shipment_transport_id, order_code, name, quantity, price });
const positions = [
  position("1", "t1", "AB-50", "Шоколад молочный проверочный с длинным названием 100г", 12000, 1), position("2", "t1", "AB-50", "Конфеты проверочные 190г", 2688, 4),
  position("3", "t1", "Cd-12", "Шоколад молочный проверочный 100г", 24000, 1), position("4", "t1", "Cd-13", "Драже проверочное 180г", 23760, 2),
  position("5", "t1", "EF-11", "Конфеты проверочные 250г", 384, 4), position("6", "t1", "GH-06", "Батончик проверочный 37г", 7105, 0.5), position("7", "t1", "IJ-07", "Батончик проверочный 41г", 7105, 0.5),
  position("8", "t2", "AB-50", "Конфеты проверочные 150г", 16128, 2), position("9", "t2", "Cd-12", "Конфеты проверочные 150г", 25536, 2),
  position("10", "t2", null, "Товар без заказа", 100, 1), position("11", null, "Cd-13", "Товар без машины", 200, 1),
];
function Positions() {
  const prices = params.get("prices") !== "no"; let number = 0;
  const amount = (value: number) => value.toLocaleString("ru-RU", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const totals = (lines: typeof positions) => ({ quantity: lines.reduce((sum, line) => sum + line.quantity, 0).toLocaleString("ru-RU"), unit: "шт",
    sum: prices ? `${amount(lines.reduce((sum, line) => sum + line.quantity * line.price, 0))} EUR` : undefined });
  const row = (line: typeof positions[number]) => <details className="item-line" key={line.id}><summary className="item-row"><span className="item-no">{++number}</span>
    <span className="item-name"><strong>{line.name}</strong><small>TEST-{line.id} · Проверка</small></span><span className="num" data-label="Кол-во">{line.quantity.toLocaleString("ru-RU")}</span><span data-label="Ед.">шт</span>
    {prices && <><span className="num" data-label="Цена">{line.price}</span><span className="num" data-label="Сумма">{amount(line.quantity * line.price)}</span></>}
    <span className="item-edit" title="Изменить позицию" aria-label="Изменить позицию">✎</span></summary><div className="item-edit-panel"><form action={record} className="inline-item-form"><label>Количество<input name="quantity" defaultValue={line.quantity}/></label></form></div></details>;
  return <main className="app-shell">
    <AppSidebar active="shipments" roles={[{ id: profile.id, code: "director", name: "Директор" }]} profile={profile}/>
    <section className="workspace admin-workspace">
      <header className="topbar"><div><p className="eyebrow">Поставка</p><h1>Проверочная поставка</h1></div></header>
      <Fold id="shipment.invoice-goods" open={false} defaultOpen={false} title="Товары из инвойса" summary="совпадает">Строки инвойса</Fold>
      <section className="panel admin-section"><div className="panel-heading"><div><p className="eyebrow">Заказ поставщику</p><h2>Позиции</h2></div>
        <div className="item-list-tools"><FoldControls within=".shipment-item-list"/><span className="page-count">{positions.length}</span></div></div>
        <div className={`shipment-item-list items-compact${prices ? "" : " no-price"}`}>
          <div className="item-row item-head" aria-hidden="true"><span>№</span><span>Товар</span><span className="num">Кол-во</span><span>Ед.</span>{prices && <><span className="num">Цена</span><span className="num">Сумма</span></>}<span/></div>
          {trucksOfLines(positions, transports, orderCodes).map(group => { const truck = transports.find(item => item.id === group.transportId);
            return <ItemTruck key={group.place} place={group.place} open={foldOpen(folds, itemFoldId(group.place), true)} defaultOpen title={truck ? `Автомобиль №${truck.sequence_no}` : "Не распределено"} plate={truck?.vehicle_plate}
              note={`заказов: ${group.orders.length} · ${group.lines.length} поз.`} {...totals(group.lines)}>
              {group.orders.map(order => <ItemOrder key={order.place} place={order.place} open={foldOpen(folds, itemFoldId(order.place), order.openByDefault)} defaultOpen={order.openByDefault} code={order.code} tone={order.tone}
                note={`${order.lines.length} поз.`} {...totals(order.lines)}>{order.lines.map(row)}</ItemOrder>)}
            </ItemTruck>; })}
          <div className="item-row item-total"><span/><strong>Итого</strong><span className="num">{totals(positions).quantity}</span><span/>{prices && <><span/><strong className="num">{totals(positions).sum}</strong></>}<span/></div>
        </div>
      </section>
    </section>
  </main>;
}

// The trucks of a shipment on the tab «Доставка» (owner 01.01.2027). `window.refuse` — the next answer is a refusal.
declare global { interface Window { refuse?: string } }
const truck = (id: string, sequence_no: number, status: string, more: Partial<PanelTransport> = {}): PanelTransport => ({ id, sequence_no, status, updated_at: "1", planned_loading_date: null, planned_arrival_date: null,
  actual_loading_date: null, actual_arrival_date: null, temperature_setpoint: null, notes: null, driver_name: null, driver_phone: null, driver_document: null, vehicle_plate: null, vehicle_make: null,
  trailer_plate: null, trailer_make: null, carrier_name: null, freight_payee: params.get("payee") === "no" ? undefined : null, purchase_pallet_tare_kg: null, sale_pallet_tare_kg: null, ...more });
const fleet = [
  truck("t1", 1, "unloaded", { carrier_name: "ТОО «Проверочный перевозчик»", ...(params.get("payee") === "no" ? {} : { freight_payee: "ТОО «Проверочный экспедитор»" }), driver_name: "Проверкин-Тестовый Проверяй Тестович", driver_phone: "+7 700 000 00 01", driver_document: "паспорт 000000001", vehicle_plate: "TEST 001", vehicle_make: "МАРКА-1",
    trailer_plate: "TEST 901", trailer_make: "МАРКА-2", purchase_pallet_tare_kg: 25, planned_loading_date: "2026-11-02", actual_loading_date: "2026-11-03", actual_arrival_date: "2026-11-14" }),
  truck("t2", 2, "arrived", { vehicle_plate: "TEST 002", carrier_name: "ТОО «Второй перевозчик»", planned_arrival_date: "2026-11-25", temperature_setpoint: "+15…+20 °C", notes: "Проверочное примечание" }),
  truck("t3", 3, "planned"), truck("t4", 4, "cancelled", { vehicle_plate: "TEST 004" }),
];
const cargo = (itemId: string, transportId: string | null, pieces: number, boxes: number, pallets: number, boxedGrossWeightKg: number): ShipmentLoadLine => ({ itemId, productId: itemId, transportId, quantity: pieces, uom: "piece", pieces, boxes, pallets,
  netWeightKg: null, grossWeightKg: null, boxedGrossWeightKg, grossWithPalletsKg: null, warnings: [] });
const loadLines = [cargo("1", "t1", 100000, 4000, 30.5, 9000.5), cargo("2", "t1", 20500, 1500, 11.7, 3000.2), cargo("3", "t2", 30300, 2100, 20.5, 5000), cargo("4", null, 200, 10, 1, 30)];
function Trucks() {
  const [trucks, setTrucks] = useState(fleet), [notices, setNotices] = useState<{ error?: string; success?: string }>({});
  const canEdit = params.get("edit") !== "no";
  useEffect(() => { window.act = async (name, data) => {
    window.submitted.push([["action", name], ...[...data.entries()].map(([key, value]) => [key, String(value)] as [string, string])]);
    await new Promise(done => setTimeout(done, 30));
    if (window.refuse) { setNotices({ error: window.refuse }); window.refuse = undefined; return; }
    setNotices({ success: "Сохранено" });
    setTrucks(all => all.map(item => item.id !== data.get("transport_id") ? item : { ...item, updated_at: `${item.updated_at}1`, ...(name === "update" ? { driver_name: String(data.get("driver_name")) } : {}),
      ...(name === "status" ? { status: String(data.get("status")) } : {}), ...(name === "weight" ? { purchase_pallet_tare_kg: Number(data.get("pallet_tare_kg")) } : {}) }));
  }; }, []);
  return <main className="app-shell">
    <AppSidebar active="shipments" roles={[{ id: profile.id, code: "director", name: "Директор" }]} profile={profile}/>
    <section className="workspace admin-workspace">
      <header className="topbar"><div><p className="eyebrow">Поставка</p><h1>Проверочная поставка</h1></div></header>
      <ShipmentTransportsPanel shipmentId="s1" transports={trucks} receipts={new Map([["t1", "2026-11-14T20:30:00Z"]])} counted={new Map([["t1", 43]])} loadLines={loadLines} folds={folds} notices={notices} canEdit={canEdit} canReceive/>
    </section>
  </main>;
}

const view = params.get("view") ?? "batch";
createRoot(document.getElementById("root")!).render(view === "dashboard" ? <Dashboard/> : view === "positions" ? <Positions/> : view === "trucks" ? <Trucks/> : <Batch/>);
