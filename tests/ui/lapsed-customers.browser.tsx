import React from "react";
import { createRoot } from "react-dom/client";
import { LapsedCustomersList } from "../../src/components/sales/lapsed-customers-list";
import type { RhythmReport, RhythmRow } from "../../src/lib/sales/order-rhythm";

// «Продажи → Перестали заказывать» with the synthetic customers of supabase/tests/customer_order_rhythm.test.sql.
// ?show=all — every customer; ?mine=1 — the customers of the employee «me».
const me = "c9000000-0000-4000-8000-000000000002";
const row = (n: number, customer: string, state: RhythmRow["state"], extra: Partial<RhythmRow>): RhythmRow => ({
  customer_id: `c9100000-0000-4000-8000-00000000000${n}`, customer, state, order_days: 5, first_order: "2026-07-10", last_order: "2026-11-09",
  days_since: 28, usual_days: "14.0", expected_on: "2026-11-23", times_usual: "2.0", avg_order_kzt: "280000.00", month_kzt: "608800.00",
  incomplete: false, draft_on: null, manager_id: me, manager: "Менеджер ритма", ...extra });
const report: RhythmReport = {
  date: "2026-12-07",
  rules: { late: 1.5, late_days: 7, stopped: 3, stopped_days: 30, window: 13, min_orders: 3, draft_days: 30 },
  totals: { customers: 6, stopped: 2, late: 2, ok: 1, draft: 1, few_orders: 0, at_risk_month_kzt: "811733.33", at_risk_incomplete: 1 },
  rows: [
    row(3, "ТОО «Перестал» с длинным названием для проверки переноса", "stopped", { days_since: 110, usual_days: "10.0", times_usual: "11.0", last_order: "2026-08-19", expected_on: "2026-08-29", month_kzt: "152200.00" }),
    row(9, "Euro customer", "stopped", { days_since: 46, usual_days: "7.0", times_usual: "6.6", last_order: "2026-10-22", expected_on: "2026-10-29", month_kzt: null, incomplete: true, manager_id: "x", manager: "Другой менеджер" }),
    row(2, "Задерживается", "late", { manager_id: "c9000000-0000-4000-8000-000000000001", manager: "Директор ритма" }),
    row(1, "Неровный", "late", { days_since: 20, usual_days: "6.0", times_usual: "3.3", month_kzt: "50733.33" }),
    row(6, "Черновик", "draft", { days_since: 58, draft_on: "2026-12-05" }),
    row(4, "Регулярный", "ok", { days_since: 7, usual_days: "7.0", times_usual: "1.0" }),
  ],
};
const params = new URLSearchParams(location.search);
createRoot(document.getElementById("root")!).render(<main className="workspace admin-workspace" style={{ margin: 0, width: "100%" }}>
  <header className="topbar"><div><p className="eyebrow">Продажи</p><h1>Перестали заказывать</h1></div></header>
  <LapsedCustomersList report={report} show={params.get("show") === "all" ? "all" : "attention"} mine={params.get("mine") === "1"} me={me}/>
</main>);
