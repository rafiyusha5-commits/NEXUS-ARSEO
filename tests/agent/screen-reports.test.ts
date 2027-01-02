import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { businessToday, calendarDaysBetween } from "../../src/lib/dates/business-day.ts";
import { REPORT_BY_KEY, REPORT_TOOLS } from "../../src/lib/agent/report-tools.ts";
import type { AgentDataSource } from "../../src/lib/agent/types.ts";
import { HELP_TEXT, HELP_TOPICS } from "../../src/lib/agent/help.ts";
import { SYSTEM_PROMPT } from "../../src/lib/agent/prompt.ts";
import { workflowGuides } from "../../src/lib/ui/workflow-guides.ts";
import { orderLines, effectiveSettings, type SupplierOrderReport } from "../../src/lib/replenishment/supplier-order.ts";
import { coverText, project, type CoverReport } from "../../src/lib/replenishment/stock-cover.ts";

// The newer screens in the assistant (01.01.2027): «Хватит ли товара», «Заказ поставщику», «Перестали заказывать»,
// «Ассортимент» and «Недопоставки». The assistant must name what the screen shows, so the reports go through the same
// calculation as the screens. Synthetic data.
const tool = REPORT_TOOLS[0];
const P1 = "11111111-1111-4111-8111-111111111111", P2 = "22222222-2222-4222-8222-222222222222", P3 = "33333333-3333-4333-8333-333333333333";
const AKT = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", ALA = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const SUPPLIER = "cccccccc-cccc-4ccc-8ccc-cccccccccccc", CUSTOMER = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const SALE = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee", SHIPMENT = "ffffffff-ffff-4fff-8fff-ffffffffffff";

type Call = { rpc: string; args: Record<string, unknown> };
async function ask(input: Record<string, string | number>, value: unknown, calls: Call[] = []) {
  const source = { async readReport(rpc: string, args: Record<string, unknown>) { calls.push({ rpc, args }); return value; } } as unknown as AgentDataSource;
  const result = await tool.run({ userId: CUSTOMER, signal: new AbortController().signal, data: source }, input);
  const rows = result.rows.map(row => ({ part: String(row.values.report_part), text: String(row.values.record_details), references: row.references }));
  for (const row of rows) assert.doesNotMatch(row.text, /скрыт/, `nothing ordinary is taken for personal data: ${row.text}`);
  return { ...result, parts: rows, of: (part: string) => rows.filter(row => row.part === part) };
}

const window = { as_of: "2027-01-10", days: 56, from: "2026-11-15", to: "2027-01-09", weeks: 8, confirmed: true, complete_from: "2026-11-01",
  shortened: false, set_by: "Сотрудник", reason: "Все продажи в Nexus", can_set_history: false };
const warehouses = [{ id: AKT, code: "AKT", name: "Актобе" }, { id: ALA, code: "ALA", name: "Алматы" }];
const product = (product_id: string, sku: string, name: string) => ({ product_id, sku, name, brand: "Бренд А", status: "active", shelf_life_days: 360,
  box_pieces: "60", supplier_id: SUPPLIER, supplier: "Поставщик А", articles: ["A-1"], barcodes: ["4600000000017"] });
const cover = (warehouse_id: string, on_hand: string, sold: string, more: object = {}) => ({ warehouse_id, on_hand, reserved: "0", unusable: "0", nearest_expiry: "2027-09-01",
  inbound: [], inbound_overdue: "0", inbound_undated: "0", unconfirmed: "0", orders: [], sold, sale_days: 20, uom_unknown: false, ...more });
const stockCover = { ...window, warehouses, suppliers: [{ id: SUPPLIER, name: "Поставщик А" }], rows: [
  { ...product(P1, "900001", "Шоколад молочный"), ...cover(ALA, "1200", "4480", { reserved: "300", inbound: [{ date: "2027-01-28", quantity: "2000" }] }) },
  { ...product(P2, "900002", "Шоколад тёмный"), ...cover(AKT, "0", "560") },
  { ...product(P3, "900003", "Печенье овсяное"), ...cover(ALA, "90000", "560") },
] } as unknown as CoverReport;

describe("the assistant knows «Хватит ли товара»", () => {
  it("names what runs out first, in the words and dates of the screen", async () => {
    const calls: Call[] = [];
    const answer = await ask({ report: "stock_cover" }, stockCover, calls);
    assert.deepEqual(calls, [{ rpc: "stock_cover", args: { p_weeks: 8 } }]);
    const rows = answer.of("товары");
    assert.equal(rows.length, 2, "what is enough for long is not in the list, as on the screen");
    assert.match(rows[0].text, /артикул: 900002[\s\S]*склад: Актобе[\s\S]*состояние: Нет в наличии/);
    const line = stockCover.rows[0];
    assert.match(rows[1].text, /состояние: Закончится до прихода/);
    assert.ok(rows[1].text.includes(coverText(project(line, stockCover, 56))), rows[1].text);
    assert.match(rows[1].text, /свободно, шт\.: 900\n/);
    assert.match(rows[1].text, /в пути, шт\.: 2 000\n/);
    assert.equal(rows[1].references?.product_id, P1);
    assert.match(answer.of("итог")[0].text, /нет в наличии: 1\n[\s\S]*закончится до прихода: 1\n[\s\S]*хватает: 1/);
  });

  it("finds a product that is enough when it is asked for by article or by words in any place", async () => {
    const byArticle = await ask({ report: "stock_cover", query: "900003" }, stockCover);
    assert.equal(byArticle.of("товары").length, 1);
    assert.match(byArticle.of("товары")[0].text, /состояние: Хватает/);
    const byWords = await ask({ report: "stock_cover", query: "шоколад алматы" }, stockCover);
    assert.deepEqual(byWords.of("товары").map(row => row.references?.product_id), [P1]);
  });

  it("takes «soon» from days, exactly", async () => {
    // 1200 pieces at 80 a day last 15 days: within 16 days it is soon, within 15 it is not.
    const only = { ...stockCover, rows: [{ ...stockCover.rows[0], inbound: [] }] };
    assert.equal((await ask({ report: "stock_cover", days: 16 }, only)).of("товары").length, 1);
    assert.equal((await ask({ report: "stock_cover", days: 15 }, only)).of("товары").length, 0);
  });

  it("says that the sales history is not confirmed", async () => {
    const answer = await ask({ report: "stock_cover" }, { ...stockCover, confirmed: false, complete_from: null, set_by: null, reason: null });
    assert.match(answer.of("итог")[0].text, /история продаж: не подтверждена/);
  });

  it("opens one product: warehouses, what is on the way, open orders, batches and weekly sales", async () => {
    const calls: Call[] = [];
    const card = { ...window, product: product(P1, "900001", "Шоколад молочный"), warehouses,
      rows: [cover(ALA, "1200", "4480", { reserved: "300" }), cover(AKT, "5000", "560")],
      batches: [{ warehouse_id: ALA, batch: "240915-01", status: "available", expired: false, expiry: "2027-09-01", manufactured: "2026-09-01", on_hand: "1200", reserved: "300", shelf_pct: "64.1" }],
      inbound: [{ shipment_id: SHIPMENT, shipment_number: "NAR-2026-0007", vehicle: 1, warehouse_id: AKT, shipment_status: "in_transit", vehicle_status: "in_transit", quantity: "2000", ordered: "2000", arrival: "2027-01-28", arrived: false },
        { shipment_id: SHIPMENT, shipment_number: "NAR-2026-0008", vehicle: null, warehouse_id: AKT, shipment_status: "in_production", vehicle_status: null, quantity: null, ordered: "600", arrival: null, arrived: false }],
      orders: [{ sale_id: SALE, sale_number: "SO-2026-000123", status: "reserved", warehouse_id: ALA, customer: "Сеть Б", planned: "2027-01-12", quantity: "300", reserved: "300" }],
      weekly_from: "2026-10-12", weekly: [{ week: "2026-12-28", warehouse_id: ALA, quantity: "500" }, { week: "2026-12-28", warehouse_id: AKT, quantity: "60" }, { week: "2027-01-04", warehouse_id: ALA, quantity: "560" }] };
    const answer = await ask({ report: "stock_cover_product", product_id: P1 }, card, calls);
    assert.deepEqual(calls, [{ rpc: "stock_cover_product", args: { p_product_id: P1, p_weeks: 8 } }]);
    assert.match(answer.of("итог")[0].text, /артикул: 900001/);
    assert.equal(answer.of("склады").length, 2);
    assert.match(answer.of("едет и заказано")[0].text, /поставка: NAR-2026-0007[\s\S]*количество, шт\.: 2 000[\s\S]*прибытие: 28\.01\.2027/);
    assert.match(answer.of("едет и заказано")[1].text, /заказано, поставщик не подтвердил — не считается|заказано, поставщик не подтвердил - не считается/);
    assert.match(answer.of("открытые заказы")[0].text, /заказ: SO-2026-000123[\s\S]*покупатель: Сеть Б/, "the order number is readable");
    assert.equal(answer.of("открытые заказы")[0].references?.sale_id, SALE);
    assert.match(answer.of("партии")[0].text, /годен до: 01\.09\.2027/);
    assert.match(answer.of("продажи по неделям")[0].text, /неделя с: 04\.01\.2027\nпродано, шт\.: 560/, "the last week first");
    assert.match(answer.of("продажи по неделям")[1].text, /неделя с: 28\.12\.2026\nпродано, шт\.: 560/, "all warehouses together");
    const missing = await ask({ report: "stock_cover_product" }, card);
    assert.match(missing.notes[0], /нужно: product_id/);
  });
});

const order = { ...window, can_edit: true, supplier: { id: SUPPLIER, name: "Поставщик А" }, hub: warehouses[0], warehouses,
  settings: { productionDays: 14, transitDays: 31, distributionDays: 3, coverDays: 30, serviceZ: 1.65, minShelfPct: 0, defaultUnit: "box", units: {} },
  settings_reason: "Договор", settings_by: "Сотрудник", settings_at: "2026-12-20T08:00:00Z",
  products: [P1, P2, P3].map((product_id, i) => ({ product_id, sku: `90000${i + 1}`, name: ["Шоколад молочный", "Шоколад тёмный", "Печенье овсяное"][i], brand: "Бренд А",
    shelf_life_days: 360, box_pieces: i === 1 ? null : "60", pallet_pieces: "3000", truck_pieces: "90000" })),
  rows: stockCover.rows.map(row => ({ ...row, sold_sq: String(Number(row.sold) ** 2 / 40) })), batches: [] } as unknown as SupplierOrderReport;

describe("the assistant knows «Заказ поставщику»", () => {
  it("names the quantity the screen recommends, and why there is none", async () => {
    const calls: Call[] = [];
    const answer = await ask({ report: "supplier_order", counterparty_id: SUPPLIER }, order, calls);
    assert.deepEqual(calls, [{ rpc: "supplier_order", args: { p_supplier_id: SUPPLIER, p_weeks: 8 } }]);
    const expected = orderLines(order, effectiveSettings(order)).find(line => line.product.product_id === P1)!;
    assert.ok((expected.recommendedUnits ?? 0) > 0);
    const rows = answer.of("товары");
    assert.deepEqual(rows.map(row => row.references?.product_id), [P1, P2], "what needs no order is left out; what cannot be calculated stays");
    const units = new Intl.NumberFormat("ru-RU").format(expected.recommendedUnits! * 60).replace(/\s/g, " ");
    assert.ok(rows[0].text.includes(`рекомендуем: ${expected.recommendedUnits} короб`), rows[0].text);
    assert.ok(rows[0].text.includes(`рекомендуем, шт.: ${units}\n`), rows[0].text);
    assert.match(rows[1].text, /рекомендации нет: Не задано, сколько штук в коробе/);
    assert.doesNotMatch(rows[1].text, /рекомендуем/);
    assert.match(answer.of("итог")[0].text, /ничего не заказано/);
    assert.match(answer.of("итог")[0].text, /товаров к заказу: 1\n/);
  });

  it("recalculates for the days asked for", async () => {
    const answer = await ask({ report: "supplier_order", counterparty_id: SUPPLIER, days: 60 }, order);
    const expected = orderLines(order, effectiveSettings(order, 60)).find(line => line.product.product_id === P1)!;
    assert.ok(answer.of("товары")[0].text.includes(`рекомендуем: ${expected.recommendedUnits} короб`));
    assert.match(answer.of("итог")[0].text, /заказ на, дней продаж: 60\n/);
  });

  it("gives no recommendation by default terms, and says what to do", async () => {
    const answer = await ask({ report: "supplier_order", counterparty_id: SUPPLIER }, { ...order, settings: null, settings_by: null, settings_at: null, settings_reason: null });
    assert.match(answer.of("итог")[0].text, /настройки поставщика: не сохранены/);
    for (const row of answer.of("товары")) { assert.match(row.text, /рекомендации нет: Сохраните настройки поставщика/); assert.doesNotMatch(row.text, /рекомендуем/); }
  });

  it("lists the suppliers when none is named", async () => {
    const calls: Call[] = [];
    const answer = await ask({ report: "supplier_order" }, { ...window, suppliers: [{ id: SUPPLIER, name: "Поставщик А", products: 12 }] }, calls);
    assert.deepEqual(calls[0].args, { p_supplier_id: null, p_weeks: 8 });
    assert.match(answer.of("поставщики")[0].text, /поставщик: Поставщик А\nактивных товаров: 12/);
    assert.equal(answer.of("поставщики")[0].references?.counterparty_id, SUPPLIER);
  });
});

describe("the assistant knows «Перестали заказывать»", () => {
  const row = (customer_id: string, customer: string, state: string, more: object = {}) => ({ customer_id, customer, state, order_days: 9, first_order: "2026-03-01", last_order: "2026-11-20",
    days_since: 51, usual_days: "14.0", expected_on: "2026-12-04", times_usual: "3.6", avg_order_kzt: "1250000.00", month_kzt: "2717857.14", incomplete: false, draft_on: null, manager_id: null, manager: "Сотрудник", ...more });
  const rhythm = { date: "2027-01-10", rules: { late: 1.5, late_days: 7, stopped: 3, stopped_days: 30, window: 13, min_orders: 3, draft_days: 30 },
    totals: { customers: 2, stopped: 1, late: 0, ok: 1, draft: 0, few_orders: 0, at_risk_month_kzt: "2717857.14", at_risk_incomplete: 0 },
    rows: [row(CUSTOMER, "Сеть Б", "stopped"), row(P1, "Сеть В", "ok", { last_order: "2027-01-05", days_since: 5, times_usual: "0.4" })] };
  it("names who to call and why; the others only by name", async () => {
    const calls: Call[] = [];
    const answer = await ask({ report: "lapsed_customers" }, rhythm, calls);
    assert.deepEqual(calls, [{ rpc: "customer_order_rhythm", args: {} }]);
    assert.equal(answer.of("клиенты").length, 1);
    assert.match(answer.of("клиенты")[0].text, /клиент: Сеть Б\nсостояние: Перестал заказывать\nпочему: последний заказ 20\.11\.2026, 51 день назад - в 3,6 раза дольше обычного/);
    assert.match(answer.of("клиенты")[0].text, /обычно в месяц, KZT: 2 717 857\n/);
    assert.equal(answer.of("клиенты")[0].references?.customer_id, CUSTOMER);
    assert.match((await ask({ report: "lapsed_customers", query: "Сеть В" }, rhythm)).of("клиенты")[0].text, /состояние: В своём ритме/);
  });
});

describe("the assistant knows «Ассортимент»", () => {
  const abcRow = (sku: string, cls: string) => ({ product_id: P1, sku, name: "Шоколад молочный", brand: "Бренд А", class: cls, pieces: "12000", revenue: "15000000.00", revenue_share_pct: "75.00", revenue_cum_pct: "75.00",
    revenue_class: "A", profit: null, margin_pct: null, profit_share_pct: null, profit_cum_pct: null, profit_class: null, customers: 5, orders: 20, lines: 30, incomplete_lines: 0, no_revenue_lines: 0, stock_pieces: "900" });
  const abc = { from: "2026-10-13", to: "2027-01-10", basis: "revenue", amounts: false, stock: true, borders: { a: 80, b: 95 },
    totals: { products: 4, pieces: "16000", revenue: "20000000.00", profit: null, lines: 60, incomplete_lines: 0, no_revenue_lines: 0 },
    classes: { A: { products: 1, revenue: "15000000.00", profit: null }, B: { products: 1, revenue: "3000000.00", profit: null }, C: { products: 2, revenue: "2000000.00", profit: null } },
    rows: [abcRow("900001", "A")] };

  it("gives the classes and the products, for the period of the screen when none is named", async () => {
    const calls: Call[] = [];
    const answer = await ask({ report: "abc_revenue" }, abc, calls);
    assert.equal(calls[0].rpc, "assortment_abc");
    assert.equal(calls[0].args.p_basis, "revenue");
    assert.equal(calendarDaysBetween(String(calls[0].args.p_from), String(calls[0].args.p_to)), 89);
    assert.ok(Math.abs(calendarDaysBetween(String(calls[0].args.p_to), businessToday())) <= 1);
    assert.match(answer.of("классы")[0].text, /класс: A\nтоваров: 1\nдоля товаров, %: 25\nвыручка без НДС, KZT: 15 000 000\nдоля, %: 75/);
    assert.match(answer.of("товары")[0].text, /класс: A\nартикул: 900001[\s\S]*выручка без НДС, KZT: 15 000 000/);
    assert.doesNotMatch(answer.of("товары")[0].text, /прибыль/);
    await ask({ report: "abc_profit", date: "2026-11-01", date_to: "2026-11-30" }, { ...abc, basis: "profit" }, calls);
    assert.deepEqual(calls[1], { rpc: "assortment_abc", args: { p_from: "2026-11-01", p_to: "2026-11-30", p_basis: "profit" } });
  });

  it("names the stock that does not sell and why", async () => {
    const calls: Call[] = [];
    const idle = { date: "2027-01-10", weeks: 8, cover_weeks: 26, amounts: true,
      totals: { stock: { products: 40, pieces: "90000", cost_kzt: "50000000.00" }, idle: { products: 1, pieces: "600", cost_kzt: "420000.00", incomplete: 0 }, overstock: { products: 0, pieces: "0", cost_kzt: "0", incomplete: 0 } },
      rows: [{ product_id: P3, sku: "900003", name: "Печенье овсяное", brand: "Бренд А", kind: "idle", pieces: "600", cost_kzt: "420000.00", incomplete: 0, last_sale: "2026-10-01", stock_since: "2026-08-01", idle_days: 101,
        sold_13w: "0", cover_weeks: null, nearest_expiry: "2027-03-01", warehouses: 1, held: false, in_program: false }] };
    const answer = await ask({ report: "idle_stock" }, idle, calls);
    await ask({ report: "idle_stock", days: 90 }, idle, calls);
    await ask({ report: "idle_stock", days: 1 }, idle, calls);
    assert.deepEqual(calls.map(call => call.args), [{ p_weeks: 8, p_cover_weeks: 26 }, { p_weeks: 13, p_cover_weeks: 26 }, { p_weeks: 2, p_cover_weeks: 26 }], "the database takes from 2 weeks");
    assert.match(answer.of("товары")[0].text, /вид: Не продаётся\nартикул: 900003[\s\S]*почему: последняя отгрузка 01\.10\.2026, 101 дн\. без продаж[\s\S]*себестоимость, KZT: 420 000/);
  });
});

describe("the assistant knows «Недопоставки»", () => {
  const short = (id: string, more: object = {}) => ({ id, date: "2027-01-05", sale_id: SALE, sale_number: "SO-2026-000123", sale_status: "shipped", customer_id: CUSTOMER, customer: "Сеть Б", product_id: P1, sku: "900001",
    product: "Шоколад молочный", uom: "box", ordered: "100.000", left: "80.000", short: "20.000", amount: "1440000.00", currency: "KZT", decision: "later", reason: null, note: null, delivered: "0", waiting: "20.000",
    remainder_id: P2, remainder_number: "SO-2027-000130", remainder_status: "draft", remainder_date: "2027-01-20", employee: "Сотрудник", ...more });
  const report = { from: "2026-10-13", to: "2027-01-10", rows: [short("1"), short("2", { decision: "closed", reason: "customer_refused", waiting: "0", amount: "60000.00", remainder_id: null, remainder_number: null, remainder_status: null, remainder_date: null })] };

  it("names the order, the product, the money and what became of the rest", async () => {
    const calls: Call[] = [];
    const answer = await ask({ report: "order_shortages" }, report, calls);
    assert.equal(calls[0].rpc, "order_shortage_report");
    assert.equal(calendarDaysBetween(String(calls[0].args.p_from), String(calls[0].args.p_to)), 89);
    const row = answer.of("недопоставки")[0];
    assert.match(row.text, /заказ: SO-2026-000123\nпокупатель: Сеть Б[\s\S]*заказали: 100 кор\.\nотгружаем: 80 кор\.\nне хватило: 20 кор\.[\s\S]*что стало: Ждёт товара[\s\S]*сумма, KZT: 1 440 000\n[\s\S]*остаток в заказе: SO-2027-000130/);
    assert.deepEqual([row.references?.sale_id, row.references?.customer_id, row.references?.product_id], [SALE, CUSTOMER, P1]);
  });

  it("sums by buyer; what the buyer refused is not our shortage", async () => {
    const answer = await ask({ report: "order_shortages", group: "customer" }, report);
    assert.match(answer.of("покупатели")[0].text, /покупатель: Сеть Б[\s\S]*не хватило: 20 кор\.\nсумма, KZT: 1 440 000\n[\s\S]*ждёт товара: 1\n[\s\S]*покупатель отказался: 1/);
    assert.equal((await ask({ report: "order_shortages", group: "product" }, report)).of("товары").length, 1);
  });
});

describe("the assistant is told about the new screens", () => {
  it("sends the questions about them to the reports instead of saying Nexus does not know", () => {
    for (const key of ["stock_cover", "stock_cover_product", "supplier_order", "lapsed_customers", "abc_revenue", "abc_profit", "idle_stock", "order_shortages"]) {
      assert.ok(SYSTEM_PROMPT.includes(key), key);
    }
    assert.match(HELP_TEXT.stock.text, /Хватит ли товара/);
  });

  it("explains how to work in them with the guide of the screen itself", () => {
    const topics = { stock_cover: "stock-cover", supplier_order: "supplier-order", lapsed_customers: "lapsed-customers", order_shortages: "order-shortages" } as const;
    for (const [topic, guide] of Object.entries(topics)) {
      assert.ok((HELP_TOPICS as readonly string[]).includes(topic), topic);
      const { title, text } = HELP_TEXT[topic as keyof typeof topics];
      assert.equal(title, workflowGuides[guide].title);
      for (const [step, detail] of workflowGuides[guide].steps) assert.ok(text.includes(step) && text.includes(detail), `${topic}: ${step}`);
      assert.ok(text.includes(workflowGuides[guide].note));
    }
  });
});

describe("rights of the new reports are those of the screens", () => {
  it("asks for the permissions the database function checks", () => {
    const needed: Record<string, string[]> = {
      stock_cover: ["purchase_plans.detail", "products.view", "inventory.view", "sales.view", "shipments.view"],
      stock_cover_product: ["purchase_plans.detail", "products.view", "inventory.view", "sales.view", "shipments.view"],
      supplier_order: ["purchase_plans.detail", "products.view", "inventory.view", "sales.view", "shipments.view"],
      lapsed_customers: ["sales.view", "customers.view"], abc_revenue: ["reports.view", "sales.view"],
      abc_profit: ["reports.view", "sales.view", "prices.purchase.view"], idle_stock: ["reports.view", "inventory.view"], order_shortages: ["sales.view"],
    };
    for (const [key, permissions] of Object.entries(needed)) {
      assert.deepEqual(REPORT_BY_KEY.get(key)?.permissions, permissions, key);
      assert.deepEqual(REPORT_BY_KEY.get(key)?.anyPermissions, [], key);
    }
  });
});
