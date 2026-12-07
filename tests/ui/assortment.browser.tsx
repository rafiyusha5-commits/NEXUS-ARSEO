import React from "react";
import { createRoot } from "react-dom/client";
import { AbcView, IdleView, type Query } from "../../src/components/analytics/assortment-report";
import type { AbcReport, IdleReport } from "../../src/lib/analytics/assortment";

// «Аналитика → Ассортимент» with the synthetic scenario of supabase/tests/assortment_abc.test.sql: the two views as the
// page lays them out. Which view: ?view=idle, otherwise ABC; ?amounts=0 — an employee without purchase prices.
const amounts = !location.search.includes("amounts=0");
const row = (sku: string, name: string, cls: "A" | "B" | "C", pieces: string, revenue: string, share: string, cumulative: string,
  profit: string, margin: string, profitClass: "A" | "B" | "C", stock: string) => ({
  product_id: `00000000-0000-4000-8000-00000000000${sku.at(-1)!.charCodeAt(0) % 10}`, sku, name, brand: "Синтетический бренд", class: cls,
  pieces, revenue, revenue_share_pct: share, revenue_cum_pct: cumulative, revenue_class: cls,
  profit: amounts ? profit : null, margin_pct: amounts ? margin : null, profit_share_pct: null, profit_cum_pct: null,
  profit_class: amounts ? profitClass : null, customers: 1, orders: 1, lines: 1, incomplete_lines: sku === "A7-B" ? 1 : 0, no_revenue_lines: 0, stock_pieces: stock });
const abc: AbcReport = {
  from: "2026-09-09", to: "2026-12-07", basis: "revenue", amounts, stock: true, borders: { a: 80, b: 95 },
  totals: { products: 5, pieces: "230.000", revenue: "3200000.00", profit: amounts ? "2050000.00" : null, lines: 5, incomplete_lines: 1, no_revenue_lines: 0 },
  classes: { A: { products: 3, revenue: "2900000.00", profit: amounts ? "2050000.00" : null }, B: { products: 1, revenue: "275000.00", profit: amounts ? "25000.00" : null },
    C: { products: 1, revenue: "25000.00", profit: amounts ? "-25000.00" : null } },
  rows: [
    row("A7-A", "Лидер продаж с длинным названием для проверки переноса строки", "A", "100.000", "2000000.00", "62.50", "62.50", "1500000.00", "75.00", "A", "0"),
    row("A7-G", "Пополнили", "A", "50.000", "500000.00", "15.63", "78.13", "250000.00", "50.00", "B", "40.000"),
    row("A7-C", "Маржинальный", "A", "20.000", "400000.00", "12.50", "90.63", "300000.00", "75.00", "A", "10.000"),
    row("A7-B", "Дешёвый", "B", "50.000", "275000.00", "8.59", "99.22", "25000.00", "9.09", "C", "50.000"),
    row("A7-E", "Медленный", "C", "10.000", "25000.00", "0.78", "100.00", "-25000.00", "-100.00", "C", "90.000"),
  ],
};
const idle: IdleReport = {
  date: "2026-12-07", weeks: 8, cover_weeks: 26, amounts,
  totals: { stock: { products: 7, pieces: "430.000", cost_kzt: amounts ? "2150000.00" : null },
    idle: { products: 1, pieces: "70.000", cost_kzt: amounts ? "350000.00" : null, incomplete: 0 },
    overstock: { products: 1, pieces: "90.000", cost_kzt: amounts ? "450000.00" : null, incomplete: 0 } },
  rows: [
    { product_id: "00000000-0000-4000-8000-000000000005", sku: "A7-E", name: "Медленный", brand: "Синтетический бренд", kind: "overstock", pieces: "90.000",
      cost_kzt: amounts ? "450000.00" : null, incomplete: 0, last_sale: "2026-11-07", stock_since: "2026-08-29", idle_days: 30, sold_13w: "10.000",
      cover_weeks: "117.0", nearest_expiry: "2028-01-11", warehouses: 2, held: false, in_program: true },
    { product_id: "00000000-0000-4000-8000-000000000004", sku: "A7-D", name: "Лежит", brand: "Синтетический бренд", kind: "idle", pieces: "70.000",
      cost_kzt: amounts ? "350000.00" : null, incomplete: 0, last_sale: null, stock_since: "2026-08-29", idle_days: 100, sold_13w: "0",
      cover_weeks: null, nearest_expiry: "2028-01-11", warehouses: 1, held: true, in_program: false },
  ],
};
const query: Query = next => `?${new URLSearchParams(Object.entries(next).map(([key, value]) => [key, String(value)]))}`;

function Page() {
  const view = location.search.includes("view=idle") ? "idle" : "abc";
  return <main className="workspace admin-workspace" style={{ margin: 0, width: "100%" }}>
    <header className="topbar"><div><p className="eyebrow">Аналитика</p><h1>Ассортимент</h1></div></header>
    {view === "abc" ? <AbcView report={abc} query={query} today="2026-12-07"/> : <IdleView report={idle} query={query}/>}
  </main>;
}
createRoot(document.getElementById("root")!).render(<Page/>);
