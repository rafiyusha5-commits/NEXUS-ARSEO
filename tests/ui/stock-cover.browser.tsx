import React from "react";
import { createRoot } from "react-dom/client";
import { StockCoverList } from "../../src/components/replenishment/stock-cover-list";
import { StockCoverCard } from "../../src/components/replenishment/stock-cover-card";
import { parseCoverParams, type CoverData, type CoverReport, type ProductCover } from "../../src/lib/replenishment/stock-cover";

// «Закупки → Хватит ли товара» with synthetic products on 11.12.2026: ?show=all, ?q=<article>, ?unconfirmed=1 — the
// history date not stated, ?card=1 — the card of one product.
const ala = "cf200000-0000-4000-8000-000000000001", ast = "cf200000-0000-4000-8000-000000000002";
const data = (warehouse: string, extra: Partial<CoverData>): CoverData => ({
  warehouse_id: warehouse, on_hand: "0", reserved: "0", unusable: "0", nearest_expiry: null, inbound: [], inbound_overdue: "0",
  inbound_undated: "0", unconfirmed: "0", orders: [], sold: "0", sale_days: 0, uom_unknown: false, ...extra });
const info = (n: number, name: string, extra: Partial<CoverReport["rows"][number]> = {}) => ({
  product_id: `cf300000-0000-4000-8000-00000000000${n}`, sku: `CV-P${n}`, name, brand: null, status: "active", shelf_life_days: 365,
  box_pieces: "12", supplier_id: "cf100000-0000-4000-8000-000000000001", supplier: "Cover supplier Oy", articles: [] as string[], barcodes: [] as string[], ...extra });
const p1 = info(1, "Товар запаса с длинным названием для проверки переноса строки", { articles: ["FZ-1001"], barcodes: ["4600000000017"] });
const p1ala = data(ala, { on_hand: "160", reserved: "30", unusable: "27", nearest_expiry: "2027-03-21",
  inbound: [{ date: "2026-12-11", quantity: 60 }, { date: "2026-12-21", quantity: 200 }], inbound_overdue: "50", inbound_undated: "15", unconfirmed: "80",
  orders: [{ date: "2026-12-11", quantity: 12 }, { date: "2026-12-13", quantity: 30 }], sold: "30", sale_days: 2 });
const p1ast = data(ast, { sold: "14", sale_days: 1 });
const window = { as_of: "2026-12-11", weeks: 8, from: "2026-11-21", to: "2026-12-10", days: 20, confirmed: true, shortened: true,
  complete_from: "2026-11-21", reason: "Продажи в Nexus полные с этой даты", set_by: "Планировщик запаса", set_at: "2026-12-11T08:00:00Z", can_set_history: true };
const report: CoverReport = {
  ...window,
  warehouses: [{ id: ala, code: "CV-ALA", name: "Запас Алматы" }, { id: ast, code: "CV-AST", name: "Запас Астана" }],
  suppliers: [{ id: "cf100000-0000-4000-8000-000000000001", name: "Cover supplier Oy" }],
  rows: [
    { ...p1, ...p1ala }, { ...p1, ...p1ast },
    { ...info(2, "Без пересчёта коробки"), ...data(ast, { uom_unknown: true, sold: "6", sale_days: 1 }) },
    // 10 on hand, 2 a day (40 in 20 days), 100 arrive on 21.12: runs out on 16.12, five days before.
    { ...info(3, "Заканчивается до прихода"), ...data(ala, { on_hand: "10", sold: "40", sale_days: 12, inbound: [{ date: "2026-12-21", quantity: 100 }] }) },
    { ...info(4, "Не продаётся"), ...data(ala, { on_hand: "500" }) },
  ],
};
const cover: ProductCover = {
  ...window, product: p1, warehouses: report.warehouses, rows: [p1ala, p1ast],
  batches: [
    { warehouse_id: ala, batch: "CV-B4", status: "available", expired: true, expiry: "2026-12-10", manufactured: null, on_hand: "7", reserved: "0", shelf_pct: "0" },
    { warehouse_id: ala, batch: "CV-B2", status: "available", expired: false, expiry: "2027-03-21", manufactured: null, on_hand: "60", reserved: "0", shelf_pct: "27.40" },
    { warehouse_id: ala, batch: "CV-B1", status: "available", expired: false, expiry: "2027-06-29", manufactured: "2026-06-29", on_hand: "100", reserved: "30", shelf_pct: "54.79" },
    { warehouse_id: ala, batch: "CV-B3", status: "quarantine", expired: false, expiry: "2027-10-07", manufactured: null, on_hand: "20", reserved: "0", shelf_pct: "82.19" },
  ],
  inbound: [
    { shipment_id: "cf600000-0000-4000-8000-000000000001", shipment_number: "CV-IMP-1", vehicle: 3, warehouse_id: ala, shipment_status: "in_transit", vehicle_status: "planned", quantity: "50", ordered: "50", arrival: "2026-12-08", arrived: false },
    { shipment_id: "cf600000-0000-4000-8000-000000000001", shipment_number: "CV-IMP-1", vehicle: 2, warehouse_id: ala, shipment_status: "in_transit", vehicle_status: "arrived", quantity: "60", ordered: "60", arrival: "2026-12-10", arrived: true },
    { shipment_id: "cf600000-0000-4000-8000-000000000001", shipment_number: "CV-IMP-1", vehicle: 1, warehouse_id: ala, shipment_status: "in_transit", vehicle_status: "in_transit", quantity: "200", ordered: "200", arrival: "2026-12-21", arrived: false },
    { shipment_id: "cf600000-0000-4000-8000-000000000001", shipment_number: "CV-IMP-1", vehicle: null, warehouse_id: ala, shipment_status: "in_transit", vehicle_status: null, quantity: null, ordered: "80", arrival: "2026-12-23", arrived: null },
    { shipment_id: "cf600000-0000-4000-8000-000000000004", shipment_number: "CV-IMP-NODATE", vehicle: null, warehouse_id: ala, shipment_status: "planning", vehicle_status: null, quantity: "15", ordered: "15", arrival: null, arrived: null },
  ],
  orders: [
    { sale_id: "cf800000-0000-4000-8000-000000000002", sale_number: "CV-O2", status: "reserved", warehouse_id: ala, customer: "Покупатель", planned: "2026-12-06", quantity: "12", reserved: "0" },
    { sale_id: "cf800000-0000-4000-8000-000000000001", sale_number: "CV-O1", status: "confirmed", warehouse_id: ala, customer: "Покупатель", planned: "2026-12-13", quantity: "30", reserved: "30" },
  ],
  weekly_from: "2026-09-14",
  weekly: [{ week: "2026-11-30", warehouse_id: ala, quantity: "20" }, { week: "2026-12-07", warehouse_id: ala, quantity: "10" }, { week: "2026-12-07", warehouse_id: ast, quantity: "14" }],
};
const params = new URLSearchParams(location.search);
const shown = params.get("unconfirmed") === "1" ? { ...report, confirmed: false, shortened: false, complete_from: null, reason: null, set_by: null, from: "2026-10-16", days: 56 } : report;
const form = <p className="form-help">[форма даты полной истории]</p>;
createRoot(document.getElementById("root")!).render(<main className="workspace admin-workspace" style={{ margin: 0, width: "100%" }}>
  <header className="topbar"><div><p className="eyebrow">Закупки</p><h1>Хватит ли товара</h1></div></header>
  {params.get("card") === "1"
    ? <StockCoverCard cover={cover} horizon={8} back="/replenishment/stock?q=CV-P1" historyForm={null}/>
    : <StockCoverList report={shown} filters={parseCoverParams(Object.fromEntries(params))} historyForm={form}/>}
</main>);
