import React from "react";
import { createRoot } from "react-dom/client";
import SalesPage from "../../src/app/sales/page";
import InventoryPage from "../../src/app/inventory/page";
import CounterpartiesPage from "../../src/app/counterparties/page";
import SuppliersPage from "../../src/app/suppliers/page";
import ReceivablesPage from "../../src/app/finance/receivables/page";
import PayablesPage from "../../src/app/finance/payables/page";

// The six registers with a search (docs/list-search.md): the real pages over synthetic rows. Any other address stands for
// a card, so that the browser's Back returns to the list.
const uuid = (group: string, n: number) => `${group}000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const customers = ["Пример-Маркет", "Ёлочка Трейд", "Образец Ритейл"].map((short_name, i) => ({ id: uuid("c1", i), short_name, legal_name: `ТОО «${short_name}»`, country: "KZ",
  tax_id: `00000000000${i + 1}`, roles: ["customer"], status: i === 2 ? "on_hold" : "active", min_remaining_shelf_life_pct: i === 0 ? 60 : null }));
const factories = ["Example Sweets Oy", "Örnek Gıda", "Sample Nuts GmbH"].map((legal_name, i) => ({ id: uuid("f1", i), short_name: null, legal_name, country: ["FI", "TR", "DE"][i], tax_id: `EX${i}00`,
  roles: ["manufacturer"], status: "active" }));
// Two lines of one shipment: one came without a truck, the other is in a truck and is received with it.
const shipmentItems = [[1, null], [2, uuid("a2", 1)]].map(([n, truck]) => ({ id: uuid("a3", Number(n)), uom: "piece", ordered_quantity: 100, shipment_transport_id: truck,
  product: { internal_sku: `EX-90${n}`, name: { ru: "Печенье" } }, shipment: { shipment_number: "IMP-2026-0001", destination_warehouse_id: uuid("a1", 1), status: "received" } }));
const warehouses = [{ id: uuid("a1", 1), code: "ALA", name: { ru: "Алматы" }, is_virtual: false, status: "active" }, { id: uuid("a1", 2), code: "AKT", name: { ru: "Актобе" }, is_virtual: false, status: "active" }];
const ORDERS = 1205;
// The newest first: the order № 1 is behind the first thousand rows of the answer.
const sales = Array.from({ length: ORDERS }, (_, i) => ORDERS - i).map(n => ({ id: uuid("d1", n), sale_number: `SO-2026-${String(n).padStart(4, "0")}`, planned_shipment_date: `2026-${n % 2 ? "12" : "11"}-${String(n % 28 + 1).padStart(2, "0")}`,
  status: n > 1200 ? "draft" : n > 1190 ? "confirmed" : "shipped", customer: customers[n % 3], warehouse: warehouses[n % 2], remainder_of_sale_id: n === 1204 ? uuid("d1", 1195) : null }));
const states = ["normal", "normal", "warning", "critical", "expired", "blocked"];
const balances = Array.from({ length: 240 }, (_, i) => { const state = states[i % 6]; return { balance_id: uuid("b1", i), batch_id: uuid("b2", i), batch_number: `LOT-${1000 + i}`, received_at: "2026-12-01T20:30:00+00:00", manufacture_date: i % 2 ? "2026-10-15" : null,
  expiry_date: "2027-05-31", status_reason: state === "blocked" ? "Повреждена упаковка" : null, internal_sku: `EX-${100 + i % 40}`, product_name: { ru: `Печенье образец ${i % 40}`, en: `Sample biscuit ${i % 40}` }, brand: i % 2 ? "Пример" : "Образец",
  warehouse_id: warehouses[i % 2].id, warehouse_code: warehouses[i % 2].code, warehouse_name: warehouses[i % 2].name, location_code: i % 3 ? `A-${i % 9}` : null, uom: "piece", quantity_on_hand: 1200 + i, quantity_available: 1000 + i,
  days_remaining: 160, shelf_life_percent: 71.5, shelf_life_state: state, fifo_rank: state === "blocked" ? null : 1 }; });
const aging = (currency: string, balance: number, overdue: number) => ({ currency, balance, not_due: Math.max(balance - overdue, 0), overdue, overdue_1_30: overdue, overdue_31_60: 0, overdue_61_90: 0, overdue_over_90: 0, max_days_overdue: overdue ? 12 : null, oldest_due: null });
const debt = (i: number, rows: ReturnType<typeof aging>[]) => ({ customer_id: customers[i].id, customer: customers[i].short_name, tax_id: customers[i].tax_id, credit_limit: null, limit_currency: null, deferral_days: 30, aging: rows, last_act: null });
const payable = (i: number, payee: string | null, more: object) => ({ payee_id: payee && uuid("e1", i), payee, currency: "KZT", accrued: "900000", paid: "100000", rest: "800000", open_expenses: 2, no_due_date: 0, nearest_due: "2026-12-30", overdue_amount: "0", overdue_days: null, ...more });

window.fixture = {
  tables: { sales, counterparties: [...customers, ...factories], warehouses, inventory_fifo_status: balances, shipment_items: shipmentItems, product_suppliers: [{ supplier_id: factories[0].id, product_id: "p", status: "active" }] },
  functions: {
    customer_receivables: [debt(0, [aging("KZT", 900000, 250000), aging("EUR", 1200, 0)]), debt(1, [aging("KZT", 400000, 0)]), debt(2, [aging("KZT", -50000, 0)])],
    payables_summary: [payable(1, "Пример-Транс", { overdue_days: 9, overdue_amount: "300000" }), payable(2, "Пример-Брокер", { no_due_date: 1 }), payable(3, null, {})],
  },
};
type Page = (props: { searchParams: Promise<Record<string, string>> }) => Promise<React.ReactNode>;
const pages: Record<string, Page> = { "/sales": SalesPage, "/inventory": InventoryPage, "/counterparties": CounterpartiesPage, "/suppliers": SuppliersPage, "/finance/receivables": ReceivablesPage, "/finance/payables": PayablesPage };
const page = pages[location.pathname];
const root = createRoot(document.getElementById("root")!);
if (page) void page({ searchParams: Promise.resolve(Object.fromEntries(new URLSearchParams(location.search))) }).then(node => root.render(node));
else root.render(<h1>Карточка</h1>);
