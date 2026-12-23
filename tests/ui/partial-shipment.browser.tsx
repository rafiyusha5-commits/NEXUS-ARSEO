import React from "react";
import { createRoot } from "react-dom/client";
import { OrderShortages, RemainderNotice, type LinkedOrder, type OrderShortage } from "../../src/components/sales/order-shortages";
import { PartialShipmentForm, type PartialLine } from "../../src/components/sales/partial-shipment-form";
import { ShortageReportView } from "../../src/components/sales/shortage-report";
import type { ShortageRow, ShortageView } from "../../src/lib/sales/order-shortage";

// Partial shipment (202612230100) with invented data: ?screen=order — the form of the order (&full=1: nothing falls
// short); ?screen=done — the order after the split; ?screen=report&view=list|customers|products — «Недопоставки».
const params = new URLSearchParams(location.search);
const screen = params.get("screen") ?? "order";
const line = (n: number, name: string, uom: string, quantity: number, available: number): PartialLine => ({ itemId: `ef600000-0000-4000-8000-00000000000${n}`, sku: `ТЕСТ-00${n}`, name, uom, quantity, available });
const lines = params.get("full") ? [line(3, "Печенье овсяное, 300 г", "box", 40, 40)] : [
  line(1, "Конфеты шоколадные с длинным названием для проверки переноса строки, 500 г", "box", 100, 80), line(2, "Леденцы фруктовые, 120 г", "box", 20, 0),
  line(3, "Печенье овсяное, 300 г", "box", 40, 40), line(4, "Мармелад, 250 г", "piece", 600, 600)];
const rest: LinkedOrder = { id: "r1", sale_number: "SO-2026-000124", status: "draft", planned_shipment_date: "2027-01-10" };
const shortage = (extra: Partial<OrderShortage>): OrderShortage => ({ id: "1", uom: "box", quantity_before: "100.000", quantity_left: "80.000", decision: "later", reason: null,
  note: "Машина придёт 8 января", remainder_sale_id: "r1", created_at: "2026-12-23T05:00:00Z", sku: "ТЕСТ-001", product: "Конфеты шоколадные, 500 г", employee: "Сотрудник Примерный", ...extra });
const row = (extra: Partial<ShortageRow>): ShortageRow => ({ id: "1", date: "2026-12-23", sale_id: "s1", sale_number: "SO-2026-000101", sale_status: "shipped", customer_id: "c1",
  customer: "Сеть «Пример»", product_id: "p1", sku: "ТЕСТ-001", product: "Конфеты шоколадные, 500 г", uom: "box", ordered: "100.000", left: "80.000", short: "20.000", amount: "150000.00", currency: "KZT",
  decision: "later", reason: null, note: null, delivered: "0", waiting: "20.000", remainder_id: "r1", remainder_number: "SO-2026-000124", remainder_status: "draft", remainder_date: "2027-01-10", employee: "Сотрудник Примерный", ...extra });
const rows = [row({}), row({ id: "2", product_id: "p2", sku: "ТЕСТ-002", product: "Леденцы фруктовые, 120 г", ordered: "20.000", left: "0.000", decision: "closed", reason: "out_of_stock", waiting: "0", amount: "48000.00", remainder_id: "x" }),
  row({ id: "3", sale_id: "s2", sale_number: "SO-2026-000098", customer_id: "c2", customer: "ТОО «Образец»", delivered: "20.000", waiting: "0", remainder_number: "SO-2026-000110", remainder_status: "shipped" }),
  row({ id: "4", sale_id: "s2", sale_number: "SO-2026-000098", customer_id: "c2", customer: "ТОО «Образец»", product_id: "p2", sku: "ТЕСТ-002", product: "Леденцы фруктовые, 120 г", decision: "closed", reason: "customer_refused", waiting: "0", amount: null, currency: null, note: "Взяли другой вкус" })];

function Order() {
  const [sent, setSent] = React.useState("");
  return <section className="panel admin-section"><details className="order-reschedule" open><summary>Отгрузить не весь заказ · товара хватает не на всё</summary>
    <PartialShipmentForm saleId="ef100000-0000-4000-8000-000000000001" lines={lines} today="2026-12-23" action={async data => setSent(JSON.stringify(Object.fromEntries(data)))}/></details><output data-sent hidden>{sent}</output></section>;
}
createRoot(document.getElementById("root")!).render(<main className="workspace admin-workspace" style={{ margin: 0, width: "100%" }}>
  <header className="topbar"><div><p className="eyebrow">Продажи</p><h1>{screen === "report" ? "Недопоставки" : "SO-2026-000101"}</h1></div></header>
  {screen === "order" && <Order/>}
  {screen === "done" && <><RemainderNotice parent={null} rests={[rest]} cancelled={params.get("cancelled") === "1"}/><OrderShortages orders={[rest]} shortages={[shortage({}), shortage({ id: "2", sku: "ТЕСТ-002", product: "Леденцы фруктовые, 120 г",
    quantity_before: "20.000", quantity_left: "0.000", decision: "closed", reason: "out_of_stock", note: null, remainder_sale_id: "x" })]}/></>}
  {screen === "report" && <ShortageReportView report={{ from: "2026-12-01", to: "2026-12-23", rows }} view={(params.get("view") ?? "list") as ShortageView} today="2026-12-23"/>}
</main>);
