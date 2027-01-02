import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { abcRows, classSummary, idleReason, idleRows, parseAssortmentParams, products, type AbcReport, type IdleReport, type IdleRow } from "../../src/lib/analytics/assortment.ts";
import { pageContext } from "../../src/lib/agent/page-context.ts";
import { createXlsx } from "../../src/lib/xlsx.ts";

const report: AbcReport = {
  from: "2026-09-09", to: "2026-12-07", basis: "revenue", amounts: true, stock: true, borders: { a: 80, b: 95 },
  totals: { products: 4, pieces: "230.000", revenue: "3200000.00", profit: "2050000.00", lines: 5, incomplete_lines: 0, no_revenue_lines: 0 },
  classes: { A: { products: 2, revenue: "2500000.00", profit: "1750000.00" }, B: { products: 1, revenue: "675000.00", profit: "325000.00" },
    C: { products: 1, revenue: "25000.00", profit: "-25000.00" } },
  rows: [{ product_id: "p1", sku: "=CMD()", name: "Лидер", brand: "Бренд", class: "A", pieces: "100.000", revenue: "2000000.00",
    revenue_share_pct: "62.50", revenue_cum_pct: "62.50", revenue_class: "A", profit: "1500000.00", margin_pct: "75.00", profit_share_pct: "72.29",
    profit_cum_pct: "72.29", profit_class: "A", customers: 1, orders: 1, lines: 1, incomplete_lines: 0, no_revenue_lines: 0, stock_pieces: "0" }],
};

describe("assortment report", () => {
  it("defaults to ABC by revenue for the last 90 days and 8 weeks, and never inverts the period", () => {
    assert.deepEqual(parseAssortmentParams({}, "2026-12-07"), { view: "abc", basis: "revenue", from: "2026-09-09", to: "2026-12-07", weeks: 8 });
    assert.deepEqual(parseAssortmentParams({ view: "idle", basis: "profit", from: "2026-12-01", to: "2026-11-01", weeks: "26" }, "2026-12-07"),
      { view: "idle", basis: "profit", from: "2026-11-01", to: "2026-12-01", weeks: 26 });
    const odd = parseAssortmentParams({ view: "drop", basis: "margin", weeks: "5", from: "1 Jan" }, "2026-03-01");
    assert.equal(odd.view, "abc"); assert.equal(odd.basis, "revenue"); assert.equal(odd.weeks, 8); assert.equal(odd.from, "2025-12-02");
  });
  it("says how much of the range and of the money each class is", () => {
    assert.deepEqual(classSummary(report, "A"), { products: 2, productsShare: 50, value: 2500000, valueShare: 78 });
    assert.deepEqual(classSummary({ ...report, basis: "profit" }, "C"), { products: 1, productsShare: 25, value: -25000, valueShare: -1 });
    assert.equal(classSummary({ ...report, totals: { ...report.totals, revenue: "0" } }, "A").valueShare, null);
  });
  it("explains why a product is in the list of stock that does not sell", () => {
    const row: IdleRow = { product_id: "p", sku: "S", name: "N", brand: "B", kind: "idle", pieces: "70.000", cost_kzt: "350000.00", incomplete: 0,
      last_sale: null, stock_since: "2026-08-29", idle_days: 100, sold_13w: "0", cover_weeks: null, nearest_expiry: null, warehouses: 1, held: false, in_program: false };
    assert.equal(idleReason(row, 8), "не отгружался с прихода 29.08.2026 (100 дн.)");
    assert.equal(idleReason({ ...row, last_sale: "2026-10-01", idle_days: 67 }, 8), "последняя отгрузка 01.10.2026 — 67 дн. без продаж (порог 8 нед.)");
    assert.equal(idleReason({ ...row, last_sale: "2026-10-01", stock_since: "2026-10-01", idle_days: 67 }, 8), "последняя отгрузка 01.10.2026 — 67 дн. без продаж (порог 8 нед.)");
    // Sold out and brought again: the days count from the arrival, and the text says so.
    assert.equal(idleReason({ ...row, last_sale: "2026-08-01", stock_since: "2026-10-01", idle_days: 67 }, 8),
      "последняя отгрузка 01.08.2026, нынешний остаток пришёл 01.10.2026 — 67 дн. без продаж (порог 8 нед.)");
    assert.equal(idleReason({ ...row, kind: "overstock", cover_weeks: "117.0", sold_13w: "10.000" }, 8), "запаса на 117 нед. при продажах 10 шт. за 13 недель");
  });
  it("exports profit columns only with purchase prices and keeps text as text", () => {
    const full = abcRows(report);
    assert.ok(full[0].includes("Валовая прибыль, KZT") && full[0].includes("Свободный остаток, шт."));
    assert.deepEqual(full[1].slice(0, 6), ["A", "=CMD()", "Лидер", "Бренд", 100, 2000000]);
    const limited = abcRows({ ...report, amounts: false, stock: false, rows: report.rows.map(row => ({ ...row, profit: null, margin_pct: null, profit_class: null })) });
    assert.ok(!limited[0].includes("Валовая прибыль, KZT") && !limited[0].includes("Свободный остаток, шт."));
    assert.equal(limited[0].length, limited[1].length);
    const idle: IdleReport = { date: "2026-12-07", weeks: 8, cover_weeks: 26, amounts: false,
      totals: { stock: { products: 1, pieces: "70", cost_kzt: null }, idle: { products: 1, pieces: "70", cost_kzt: null, incomplete: 0 },
        overstock: { products: 0, pieces: "0", cost_kzt: null, incomplete: 0 } },
      rows: [{ product_id: "p", sku: "S", name: "N", brand: "B", kind: "idle", pieces: "70.000", cost_kzt: null, incomplete: 0, last_sale: null,
        stock_since: "2026-08-29", idle_days: 100, sold_13w: "0", cover_weeks: null, nearest_expiry: "2027-01-01", warehouses: 1, held: false, in_program: true }] };
    const rows = idleRows(idle);
    assert.ok(!rows[0].includes("Себестоимость, KZT")); assert.equal(rows[0].length, rows[1].length);
    assert.equal(rows[1][0], "Не продаётся"); assert.equal(rows[1].at(-1), "да");
    const file = Buffer.from(createXlsx([{ name: "ABC", rows: full }]));
    assert.equal(file.subarray(0, 2).toString(), "PK");
  });
  it("counts products in Russian", () => {
    assert.deepEqual([1, 2, 5, 11, 21, 22, 112, 1001].map(products), ["1 товар", "2 товара", "5 товаров", "11 товаров", "21 товар", "22 товара", "112 товаров", "1\u00a0001 товар"]);
  });
  it("is a page the assistant knows, with its period", () => {
    assert.deepEqual(pageContext("/analytics/assortment?view=abc&from=2026-09-09&to=2026-12-07"),
      { label: "Ассортимент: ABC и товар без продаж", period: { from: "2026-09-09", to: "2026-12-07" } });
  });
});
