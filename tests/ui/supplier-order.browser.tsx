import React from "react";
import { createRoot } from "react-dom/client";
import { SupplierOrderView } from "../../src/components/replenishment/supplier-order-view";
import { effectiveSettings, orderLines, type OrderSettings, type SupplierOrderReport } from "../../src/lib/replenishment/supplier-order";
import type { CoverData } from "../../src/lib/replenishment/stock-cover";

// «Закупки → Заказ поставщику» with a synthetic supplier on 11.12.2026: the real view and the real calculation.
// ?nosettings=1 — the supplier's settings are not saved yet.
const akt = "ce200000-0000-4000-8000-000000000001", ala = "ce200000-0000-4000-8000-000000000002";
const data = (product: string, warehouse: string, extra: Partial<CoverData & { sold_sq: string }>) => ({
  product_id: product, warehouse_id: warehouse, on_hand: "0", reserved: "0", unusable: "0", nearest_expiry: null, inbound: [], inbound_overdue: "0",
  inbound_undated: "0", unconfirmed: "0", orders: [], sold: "0", sale_days: 0, uom_unknown: false, sold_sq: "0", ...extra });
const settings: OrderSettings = { productionDays: 10, transitDays: 20, distributionDays: 5, coverDays: 30, serviceZ: 0, minShelfPct: 0, defaultUnit: "box",
  units: { "ce300000-0000-4000-8000-000000000003": "pallet" } };
const product = (n: number, name: string, extra: Partial<SupplierOrderReport["products"][number]> = {}) => ({
  product_id: `ce300000-0000-4000-8000-00000000000${n}`, sku: `OR-P${n}`, name, brand: null, shelf_life_days: 365, box_pieces: "12", pallet_pieces: "600", truck_pieces: "19800", ...extra });
const report: SupplierOrderReport = {
  as_of: "2026-12-11", weeks: 8, from: "2026-11-21", to: "2026-12-10", days: 20, confirmed: true, shortened: true, complete_from: "2026-11-21",
  reason: "r", set_by: "Закупщик", set_at: null, can_set_history: true, can_edit: true,
  supplier: { id: "ce100000-0000-4000-8000-000000000001", name: "Order supplier Oy" },
  hub: { id: akt, code: "AKT", name: "Актобе" }, warehouses: [{ id: akt, code: "AKT", name: "Актобе" }, { id: ala, code: "ALA", name: "Алматы" }],
  settings, settings_reason: "Сроки по договору", settings_by: "Закупщик", settings_at: "2026-12-11T08:00:00Z",
  products: [product(1, "Товар с длинным названием для проверки переноса строки"), product(2, "Хватает"), product(3, "Паллетами")],
  rows: [
    // P1: Aktobe 2 a day, 100 on hand; Almaty 1 a day, 30, an order of 50 — 55 missing → 5 boxes (see the unit test).
    data("ce300000-0000-4000-8000-000000000001", akt, { on_hand: "100", sold: "40", sold_sq: "160", inbound_overdue: "50" }),
    data("ce300000-0000-4000-8000-000000000001", ala, { on_hand: "30", sold: "20", sold_sq: "20", orders: [{ date: "2026-12-15", quantity: "50" }] }),
    data("ce300000-0000-4000-8000-000000000002", akt, { on_hand: "5000", sold: "20", sold_sq: "20" }),
    // P3: 30 a day in Aktobe for 60 days = 1800, 600 on hand: 1200 missing → 2 pallets.
    data("ce300000-0000-4000-8000-000000000003", akt, { on_hand: "600", sold: "600", sold_sq: "18000" }),
  ],
  batches: [],
};
const params = new URLSearchParams(location.search);
// «В план закупок»: the action records what the form sent and answers like the database refusing a busy product.
declare global { interface Window { planSent?: Record<string, string>[] } }
const plan = { requestId: "cd900000-0000-4000-8000-000000000001", supplierId: report.supplier.id, defaultName: "Заказ Order supplier Oy от 11.12.2026", horizonDays: 65,
  action: async (_state: { error?: string }, data: FormData) => {
    (window.planSent ??= []).push(Object.fromEntries([...data.entries()].map(([k, v]) => [k, String(v)])));
    return { error: "Эти товары уже в незавершённом плане закупок: Заказ январь (черновик)." };
  } };
const shown = params.get("nosettings") === "1" ? { ...report, settings: null, settings_reason: null, settings_by: null, settings_at: null } : report;
const effective = effectiveSettings(shown);
createRoot(document.getElementById("root")!).render(<main className="workspace admin-workspace" style={{ margin: 0, width: "100%" }}>
  <header className="topbar"><div><p className="eyebrow">Закупки</p><h1>Заказ поставщику</h1></div></header>
  <SupplierOrderView report={shown} settings={effective} lines={orderLines(shown, effective)} settingsForm={<p className="form-help">[форма настроек]</p>} plan={plan}/>
</main>);
