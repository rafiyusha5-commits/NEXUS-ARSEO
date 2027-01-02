import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { REPORTS, REPORT_RPCS, REPORT_TOOLS, flattenReport } from "../../src/lib/agent/report-tools.ts";
import { TOOL_BY_NAME } from "../../src/lib/agent/tools.ts";
import { channelAllowsTool } from "../../src/lib/agent/channels.ts";
import type { AgentDataSource } from "../../src/lib/agent/types.ts";

const PRODUCT = "11111111-1111-4111-8111-111111111111";
const CUSTOMER = "22222222-2222-4222-8222-222222222222";
const tool = REPORT_TOOLS[0];
const priceList = {
  date: "2026-11-21",
  types: [{ id: "33333333-3333-4333-8333-333333333333", code: "kz_prepayment", name: "Предоплата", currency: "KZT" }],
  products: [
    { id: PRODUCT, sku: "FZ-1", name: "Шоколад", brand: "Fazer", brand_known: true, prices: { kz_prepayment: { price: "1200", origin: "calculator", valid_from: "2026-11-20" } } },
    { id: "44444444-4444-4444-8444-444444444444", sku: "MB-2", name: "Печенье", brand: "Merba", brand_known: false, prices: {}, storage_path: "documents/secret.pdf", access_token: "t0k3n" },
  ],
};
function data(value: unknown, calls: { rpc: string; args: Record<string, unknown> }[] = []): AgentDataSource {
  return { async readReport(rpc: string, args: Record<string, unknown>) { calls.push({ rpc, args }); return value; } } as unknown as AgentDataSource;
}
const ctx = (source: AgentDataSource) => ({ userId: CUSTOMER, signal: new AbortController().signal, data: source });

describe("assistant reports (get_report)", () => {
  it("is a registered tool, available in Telegram, with a fixed list of report functions", () => {
    assert.equal(TOOL_BY_NAME.get("get_report"), tool);
    assert.ok(channelAllowsTool("telegram", "get_report"));
    assert.equal(new Set(REPORTS.map(report => report.key)).size, REPORTS.length, "every report has its own name");
    assert.deepEqual(REPORT_RPCS, new Set(REPORTS.map(report => report.rpc)));
    for (const report of REPORTS) assert.ok(report.permissions.length || report.anyPermissions.length, `${report.key} needs a permission`);
    assert.deepEqual(tool.scope?.sections.map(section => section.key), REPORTS.map(report => report.key));
  });

  it("guards money reports with the same permissions as their screens", () => {
    const of = (key: string) => REPORTS.find(report => report.key === key)!;
    assert.deepEqual(of("batch_margins").permissions, ["prices.purchase.view", "inventory.view"]);
    assert.deepEqual(of("profitability").permissions, ["prices.purchase.view", "reports.view"]);
    assert.deepEqual(of("receivables").permissions, ["receivables.view"]);
    assert.deepEqual(of("payables").permissions, ["finance.view"]);
    assert.deepEqual(of("cash_calendar").permissions, ["finance.view"]);
  });

  it("reports losses with their screen rights and passes the group as a fixed argument", async () => {
    const of = (key: string) => REPORTS.find(report => report.key === key)!;
    assert.deepEqual(of("losses").permissions, ["reports.view", "inventory.view"]);
    assert.deepEqual(of("loss_risk").permissions, ["reports.view", "inventory.view"]);
    const calls: { rpc: string; args: Record<string, unknown> }[] = [];
    await tool.run(ctx(data({ rows: [] }, calls)), { report: "losses", group: "reason", date: "2026-11-01", date_to: "2026-11-28" });
    await tool.run(ctx(data({ rows: [] }, calls)), { report: "loss_risk" });
    assert.deepEqual(calls, [
      { rpc: "loss_report", args: { p_group: "reason", p_from: "2026-11-01", p_to: "2026-11-28" } },
      { rpc: "loss_risk", args: { p_group: "bucket" } },
    ]);
  });

  it("flattens a report into rows, keeps identifiers as references and drops secrets", () => {
    const rows = flattenReport(priceList);
    assert.deepEqual(rows.map(row => row.part), ["итог", "types", "products", "products"]);
    assert.equal(rows[2].references.id, PRODUCT);
    const text = JSON.stringify(rows);
    assert.ok(!text.includes("secret.pdf") && !text.includes("t0k3n"));
  });

  it("returns filtered rows of the report and the summary, with paging", async () => {
    const calls: { rpc: string; args: Record<string, unknown> }[] = [];
    const result = await tool.run(ctx(data(priceList, calls)), { report: "price_list", query: "fazer" });
    assert.deepEqual(calls, [{ rpc: "price_list", args: { p_date: null } }]);
    assert.equal(result.rows.length, 2);
    assert.match(String(result.rows[1].values.record_details), /sku: FZ-1[\s\S]*prices: kz_prepayment: price: 1200/);
    assert.ok(!JSON.stringify(result).includes("Печенье"));
    const page = await tool.run(ctx(data(priceList)), { report: "price_list", limit: 1, offset: 1 });
    assert.equal(page.rows.length, 1);
    assert.equal(page.truncated, true);
  });

  it("finds the phrase as written, and only when it is nowhere — every word of it", async () => {
    const list = { rows: [{ name: "Сеть В" }, { name: "Сеть Б в Астане" }, { name: "Печенье Ромашка", warehouse: "Алматы" }] };
    const found = async (query: string) => (await tool.run(ctx(data(list)), { report: "receivables", query })).rows.map(row => String(row.values.record_details).split("\n")[0]);
    assert.deepEqual(await found("сеть в"), ["name: Сеть В"]);
    assert.deepEqual(await found("ромашка алматы"), ["name: Печенье Ромашка"]);
    assert.deepEqual(await found("ромашка астана"), []);
  });

  it("shows the numbers of orders and shipments, which look like a card number, and finds them by the number", async () => {
    const lines = { rows: [{ number: "SO-2026-000123", amount: "1250000.00" }, { number: "NAR-2026-0007" }, { number: "900101300123" }] };
    const result = await tool.run(ctx(data(lines)), { report: "receivables" });
    assert.deepEqual(result.rows.map(row => String(row.values.record_details).split("\n")[0]), ["number: SO-2026-000123", "number: NAR-2026-0007", "number: [скрыт ИИН]"]);
    assert.equal((await tool.run(ctx(data(lines)), { report: "receivables", query: "SO-2026-000123" })).rows.length, 1);
    // The customer's statement writes the number inside a phrase, a count may list several; a phone next to it is hidden.
    const phrases = { rows: [{ title: "Отгрузка по заказу SO-2026-000123" }, { title: ["SO-2026-000123", "SO-2026-000124"] }, { title: "Возврат RT-2026-000005 по заказу SO-2026-000123" }, { title: "Заказ SO-2026-000123, тел. +7 701 555 44 33" }] };
    const shown = (await tool.run(ctx(data(phrases)), { report: "receivables" })).rows.map(row => String(row.values.record_details));
    assert.deepEqual(shown.slice(0, 3), ["title: Отгрузка по заказу SO-2026-000123", "title: SO-2026-000123, SO-2026-000124", "title: Возврат RT-2026-000005 по заказу SO-2026-000123"]);
    assert.doesNotMatch(shown[3], /701|555/);
    assert.equal((await tool.run(ctx(data(phrases)), { report: "receivables", query: "заказу SO-2026-000123" })).rows.length, 2);
  });

  it("asks for a missing identifier instead of calling the function", async () => {
    const calls: { rpc: string; args: Record<string, unknown> }[] = [];
    const result = await tool.run(ctx(data({}, calls)), { report: "customer_statement" });
    assert.equal(calls.length, 0);
    assert.match(result.notes[0], /нужно: customer_id/);
    const statement = await tool.run(ctx(data({ rows: [] }, calls)), { report: "customer_statement", customer_id: CUSTOMER });
    assert.deepEqual(calls[0], { rpc: "customer_statement", args: { p_customer_id: CUSTOMER } });
    assert.equal(statement.rows.length, 0);
  });

  it("reads the journal of inventory counts with the rights of their screens, nothing to change", async () => {
    const calls: { rpc: string; args: Record<string, unknown> }[] = [];
    await tool.run(ctx(data({ counts: [{ number: "ИНВ-000001", status: "review", warehouse: "Алматы" }] }, calls)), { report: "inventory_counts" });
    assert.deepEqual(calls[0], { rpc: "inventory_count_list", args: { p_limit: 100 } });
    const of = (key: string) => REPORTS.find(report => report.key === key)!;
    assert.deepEqual(of("inventory_counts").anyPermissions, ["inventory.view", "inventory.count.manage", "inventory.count.record", "inventory.count.approve"]);
  });

  it("reads the payment calendar by weeks: one row per currency and per week, nothing to change", async () => {
    const calls: { rpc: string; args: Record<string, unknown> }[] = [];
    const calendar = { step: "week", receivables: true, goods: false, currencies: [{ currency: "KZT", first_gap: "2026-12-07", periods: [{ start: "2026-11-23", closing: "-200000.00" }] }],
      flat_periods: [{ currency: "KZT", start: "2026-11-23", out_payables: "300000.00", closing: "-200000.00", gap: true }] };
    const result = await tool.run(ctx(data(calendar, calls)), { report: "cash_calendar" });
    assert.deepEqual(calls, [{ rpc: "cash_calendar", args: { p_step: "week", p_periods: 13 } }]);
    assert.deepEqual(result.rows.map(row => row.values.report_part), ["итог", "currencies", "flat_periods"]);
    assert.match(String(result.rows[2].values.record_details), /currency: KZT[\s\S]*gap: да/);
  });

  it("reads the executive dashboard with its own right and the month as a fixed argument", async () => {
    const calls: { rpc: string; args: Record<string, unknown> }[] = [];
    const dashboard = { month: "2026-11-01", tiles: [{ tile: "cash", status: "ok", nearest: { currency: "EUR", date: "2026-12-12" } }, { tile: "shipments", status: "error" }] };
    const result = await tool.run(ctx(data(dashboard, calls)), { report: "executive_dashboard" });
    assert.deepEqual(calls[0], { rpc: "executive_dashboard", args: { p_month: null } });
    assert.deepEqual(result.rows.map(row => row.values.report_part), ["итог", "tiles", "tiles"]);
    assert.match(String(result.rows[2].values.record_details), /status: error/);
    assert.deepEqual(REPORTS.find(report => report.key === "executive_dashboard")!.permissions, ["dashboard.executive.view"]);
  });

  it("reads trade spend and promotions with the rights of their screens and fixed argument names (07.12.2026)", async () => {
    const of = (key: string) => REPORTS.find(report => report.key === key)!;
    assert.deepEqual(of("trade_profit").permissions, ["trade_spend.view", "reports.view", "prices.purchase.view"], "profit after trade spend is profitability");
    for (const key of ["trade_accruals", "promo_results", "promo_claims", "trade_acts"]) assert.deepEqual(of(key).permissions, ["trade_spend.view"], key);
    const calls: { rpc: string; args: Record<string, unknown> }[] = [];
    await tool.run(ctx(data({ rows: [] }, calls)), { report: "trade_profit", date: "2026-11-01", date_to: "2026-11-30" });
    await tool.run(ctx(data({ rows: [] }, calls)), { report: "trade_accruals", date: "2026-10-01", date_to: "2026-12-31" });
    await tool.run(ctx(data({ rows: [] }, calls)), { report: "promo_results", date: "2026-06-01", date_to: "2026-12-07" });
    await tool.run(ctx(data([], calls)), { report: "trade_acts" });
    const missing = await tool.run(ctx(data([], calls)), { report: "promo_claims" });
    assert.match(missing.notes[0], /нужно: program_id/);
    const noPeriod = await tool.run(ctx(data([], calls)), { report: "trade_profit" });
    assert.match(noPeriod.notes[0], /нужно: date и date_to/);
    await tool.run(ctx(data([], calls)), { report: "promo_claims", program_id: PRODUCT });
    assert.deepEqual(calls, [
      { rpc: "customer_trade_profitability", args: { p_from: "2026-11-01", p_to: "2026-11-30" } },
      { rpc: "trade_accruals", args: { p_from: "2026-10-01", p_to: "2026-12-31" } },
      { rpc: "promo_results", args: { p_from: "2026-06-01", p_to: "2026-12-07" } },
      { rpc: "trade_acts_open", args: {} },
      { rpc: "promo_claims_of", args: { p_program_id: PRODUCT } },
    ]);
  });

  it("shows the products of a promotion and the lines of a chain's report under what they belong to", async () => {
    const results = { from: "2026-06-01", to: "2026-12-07", currency: "KZT", profit_visible: true, rows: [
      { program_id: CUSTOMER, name: "Зимняя акция", customer: "Сеть Синтетика", result: "31785.71", roi_pct: "95.70", finished: true,
        products: [{ product_id: PRODUCT, product: "FZ-1 · Шоколад", usual_pieces: "14", promo_pieces: "40", extra_pieces: "26" }] },
      { program_id: "55555555-5555-4555-8555-555555555555", name: "Весенняя акция", customer: "Другая сеть", result: "-100.00", finished: true, products: [] },
    ] };
    const result = await tool.run(ctx(data(results)), { report: "promo_results", date: "2026-06-01", date_to: "2026-12-07", query: "зимняя" });
    assert.deepEqual(result.rows.map(row => row.values.report_part), ["итог", "rows", "rows.products"]);
    assert.match(String(result.rows[2].values.record_details), /входит в: Зимняя акция[\s\S]*extra_pieces: 26/);
    assert.equal(result.rows[1].references?.program_id, CUSTOMER, "the promotion's id is a reference for promo_claims");
    const claims = [{ id: CUSTOMER, document_number: "Р-17", customer: "Сеть Синтетика", status: "draft", claimed: "26000.00",
      lines: [{ id: PRODUCT, product: "FZ-1 · Шоколад", quantity_pieces: "30", claimed_amount: "26000.00", expected_amount: "25200.00", difference: "800.00", flags: ["claimed_more"] }] }];
    const claimRows = await tool.run(ctx(data(claims)), { report: "promo_claims", program_id: CUSTOMER });
    assert.deepEqual(claimRows.rows.map(row => row.values.report_part), ["", ".lines"].map(part => part));
    assert.match(String(claimRows.rows[1].values.record_details), /входит в: Р-17[\s\S]*difference: 800[\s\S]*flags: claimed_more/);
    // Reports that are not marked nested keep one row per item.
    const calendar = await tool.run(ctx(data({ currencies: [{ currency: "KZT", periods: [{ start: "2026-12-07" }] }] })), { report: "cash_calendar" });
    assert.deepEqual(calendar.rows.map(row => row.values.report_part), ["currencies"]);
  });

  it("shows amounts the database writes as text, and still hides whole numbers that may be identifiers", async () => {
    const rows = [{ payee: "ИП Перевозчик", currency: "KZT", rest: "1250000.00", overdue: "-9500.50", pieces: "40.000", tax_id: "880000000035",
      phone: "87011234567", note: "Счёт 1250000.00 KZT" }];
    const result = await tool.run(ctx(data(rows)), { report: "payables" });
    const details = String(result.rows[0].values.record_details);
    assert.match(details, /rest: 1\s250\s000\n/u, "an amount from 10 000 up reaches the answer (it was hidden before 07.12.2026)");
    assert.match(details, /overdue: -9\s500,5\n/u);
    assert.match(details, /pieces: 40\n/);
    assert.ok(!details.includes("880000000035") && !details.includes("87011234567"), "BIN and phone stay hidden");
    assert.ok(!details.includes("1250000"), "money in free text stays masked");
    // From 100 million up in millions: nine digits in a row would be hidden on the way to the model.
    const large = await tool.run(ctx(data([{ customer: "Сеть", revenue_net: "166968852.12", profit: 275000000 }])), { report: "receivables" });
    assert.match(String(large.rows[0].values.record_details), /revenue_net: 166,97 млн\nprofit: 275,00 млн/u);
  });

  it("passes the period and group of profitability as fixed argument names", async () => {
    const calls: { rpc: string; args: Record<string, unknown> }[] = [];
    await tool.run(ctx(data({ groups: [] }, calls)), { report: "profitability", group: "customer", date: "2026-11-01", date_to: "2026-11-21" });
    assert.deepEqual(calls[0], { rpc: "profitability_report", args: { p_group: "customer", p_from: "2026-11-01", p_to: "2026-11-21" } });
  });
});
