import React from "react";
import { createRoot } from "react-dom/client";
import PurchasePlansPage from "../../src/app/purchase-plans/page";
import { planHref } from "../../src/lib/replenishment/purchase-plans";

// «План закупок» by supplier (docs/purchase-plans.md): the real page over synthetic suppliers, products and quantities.
// A step changes the rows as the database does and answers as the server action does: the address and the page together.
type Row = Record<string, unknown>;
const uuid = (group: string, n: number) => `${group}000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const supplier = (n: number, short_name: string) => ({ id: uuid("c1", n), short_name, legal_name: `${short_name} (пример)`, status: "active", roles: ["supplier"] });
const suppliers = [supplier(1, "Example Oy"), supplier(2, "Sample Confectionery AB"), supplier(3, "Образец Кондитер"), supplier(4, "Muster GmbH")];
const names = ["Печенье овсяное с клюквой 120 г", "Вафли сливочные 200 г", "Шоколад молочный с цельным миндалём и солёной карамелью, подарочная упаковка 90 г", "Мармелад фруктовый 250 г", "Карамель мятная 150 г", "Пряники имбирные 300 г"];
const product = (n: number) => ({ internal_sku: String(1000 + n), name: { ru: names[n - 1] } });
const plan = (n: number, of: number, name: string, status: string, day: number, more: Row = {}): Row => ({ id: uuid("a1", n), name, version: 1, status, source: "supplier_order", horizon_start: `2026-12-${day}`, horizon_end: "2027-03-10", created_at: `2026-12-${day}T08:00:00Z`, created_by: "u",
  logistic_reviewed_at: null, approved_at: null, review_comment: null, supplier_id: suppliers[of - 1].id, supplier: suppliers[of - 1], forecast: null, ...more });
const line = (of: number, n: number, demand: number, stock: number, transit: number, rounded: number, boxes: number, more: Row = {}): Row => ({ id: uuid("b1", of * 100 + n), purchase_plan_id: uuid("a1", of), product_id: uuid("e1", n), product: product(n), forecast_demand: String(demand), stock_on_hand: String(stock),
  stock_in_transit: String(transit), stock_reserved: "0", safety_stock: "0", expiring_before_sale: "0", suggested_quantity: String(rounded), rounded_quantity: String(rounded), rounding_uom: "box", pack_multiple: "60", approved_quantity: String(boxes * 60), planned_order_date: null, shipment_id: null, comment: null, ...more });
const empty = location.search.includes("nothing");
const forecast = { name: "Продажи, первый квартал", version: 2 };
window.fixture = {
  tables: {
    purchase_plans: empty ? [] : [
      plan(1, 1, "Example Oy, заказ на январь", "draft", 20), plan(2, 2, "Вафли и мармелад на весну", "in_review", 19, { source: "forecast", forecast }),
      plan(3, 3, "Карамель к празднику", "in_review", 18, { logistic_reviewed_at: "2026-12-19T08:00:00Z", review_comment: "Место в машине есть" }),
      plan(4, 1, "Example Oy, дозаказ шоколада", "approved", 15, { logistic_reviewed_at: "2026-12-16T08:00:00Z", approved_at: "2026-12-17T08:00:00Z" }),
      plan(5, 1, "Example Oy, заказ на декабрь", "ordered", 12, { logistic_reviewed_at: "2026-12-12T09:00:00Z", approved_at: "2026-12-13T08:00:00Z", version: 2 }), plan(6, 1, "Example Oy, заказ на декабрь", "superseded", 11), plan(7, 4, "Muster, пробная партия", "ordered", 10),
    ],
    purchase_plan_lines: empty ? [] : [
      line(1, 1, 6900, 1200, 2000, 3780, 65, { stock_reserved: "300", safety_stock: "500", expiring_before_sale: "40", comment: "Рекомендовано 63, заказано 65 (коробов)" }), line(1, 2, 5000, 5400, 0, 0, 10, { comment: "К акции в марте" }), line(1, 3, 3000, 0, 0, 3000, 50, { safety_stock: "250" }), line(1, 4, 0, 0, 0, 600, 10),
      line(2, 2, 8000, 2400, 0, 6000, 100, { safety_stock: "400", planned_order_date: "2027-01-15" }), line(2, 4, 1500, 300, 600, 600, 10),
      line(3, 5, 2400, 0, 0, 2400, 40), line(4, 3, 12000, 0, 0, 12000, 200), line(5, 1, 6000, 0, 0, 6000, 100, { shipment_id: uuid("f1", 1) }), line(6, 1, 6000, 0, 0, 6000, 90), line(7, 6, 600, 0, 0, 600, 10, { shipment_id: uuid("f1", 2) }),
    ],
    products: names.map((_, i) => ({ id: uuid("e1", i + 1), ...product(i + 1), product_packaging: [{ uom: "box", units_per_parent: "60" }, { uom: "pallet", units_per_parent: "4800" }] })),
    counterparties: suppliers, forecasts: [{ id: uuid("d1", 1), ...forecast, horizon_start: "2027-01-01", horizon_end: "2027-03-31" }],
    routes: [{ id: uuid("71", 1), name: { ru: "Хельсинки — Актобе" } }], warehouses: [{ id: uuid("72", 1), code: "ACT", name: { ru: "Актобе" } }], currencies: [{ id: uuid("73", 1), code: "EUR" }], profiles: [{ id: "u", full_name: "Проверочный пользователь" }],
  },
  functions: {},
};
// ?as=: whose turn it is — an employee who only looks, the logistics, the register alone.
const RIGHTS: Record<string, string[]> = { viewer: ["view", "detail"], logistics: ["view", "detail", "create", "update", "review", "order"], register: ["view"] };
const as = RIGHTS[new URLSearchParams(location.search).get("as") ?? ""];
if (as) window.fixture.rights = as.map(code => `purchase_plans.${code}`);

const root = createRoot(document.getElementById("root")!);
const Shell = ({ children }: { children: React.ReactNode }) => <>{children}<p id="sent" hidden/></>;
const show = async () => root.render(<Shell>{await PurchasePlansPage({ searchParams: Promise.resolve(Object.fromEntries(new URLSearchParams(location.search))) })}</Shell>);
window.act = async (name, data) => {
  const id = data.get("p_plan_id") as string, { tables } = window.fixture, fields = Object.fromEntries(data) as Record<string, string>;
  (document.getElementById("sent") as HTMLElement).textContent = JSON.stringify([name, fields]);
  const change = (part: Row) => { tables.purchase_plans = tables.purchase_plans.map(row => row.id === id ? { ...row, ...part } : row); };
  let answer = planHref({ plan: id, success: "Готово" });
  if ((fields.p_comment ?? fields.comment) === "отказ") answer = planHref({ plan: id, error: "База не приняла изменение" });
  else if (name === "submit") change({ status: "in_review", review_comment: null });
  else if (name === "review") change(fields.decision === "approve" ? { logistic_reviewed_at: "2026-12-21T08:00:00Z", review_comment: fields.comment || null } : { status: "draft", logistic_reviewed_at: null, review_comment: fields.comment });
  else if (name === "approve") change({ status: "approved", approved_at: "2026-12-22T08:00:00Z" });
  else if (name === "remove") tables.purchase_plan_lines = tables.purchase_plan_lines.filter(row => row.id !== fields.p_line_id);
  else if (name === "save") {
    const quantity = fields.p_approved_quantity, old = tables.purchase_plan_lines.find(row => row.purchase_plan_id === id && row.product_id === fields.p_product_id);
    const next = { stock_on_hand: fields.p_stock_on_hand, suggested_quantity: fields.p_suggested_quantity, rounded_quantity: String(Math.ceil(Number(fields.p_suggested_quantity) / Number(fields.p_pack_multiple)) * Number(fields.p_pack_multiple)), rounding_uom: fields.p_rounding_uom, pack_multiple: fields.p_pack_multiple, approved_quantity: quantity, comment: fields.p_comment || null };
    const n = Number(fields.p_product_id.slice(-2));
    tables.purchase_plan_lines = old ? tables.purchase_plan_lines.map(row => row === old ? { ...row, ...next } : row) : [...tables.purchase_plan_lines, { ...line(1, n, 0, 0, 0, 0, 0), ...next }];
  }
  window.history.pushState(null, "", answer);
  await show();
};
void show();
