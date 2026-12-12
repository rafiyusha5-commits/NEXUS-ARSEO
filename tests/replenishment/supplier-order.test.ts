import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { effectiveSettings, orderLines, orderTotals, parseOrderParams, planHorizonDays, planLines, spoilage, trucksText, unitLabel,
  type OrderSettings, type SupplierOrderReport } from "../../src/lib/replenishment/supplier-order.ts";
import type { CoverData } from "../../src/lib/replenishment/stock-cover.ts";

// «Заказ поставщику» (202612110200). Hand calculations next to every check; today is 11.12.2026.
const start = Date.parse("2026-12-11T00:00:00Z") / 86_400_000;
const data = (warehouse: string, extra: Partial<CoverData & { sold_sq: string }> = {}) => ({
  product_id: "p1", warehouse_id: warehouse, on_hand: "0", reserved: "0", unusable: "0", nearest_expiry: null, inbound: [], inbound_overdue: "0",
  inbound_undated: "0", unconfirmed: "0", orders: [], sold: "0", sale_days: 0, uom_unknown: false, sold_sq: "0", ...extra });
const settings: OrderSettings = { productionDays: 10, transitDays: 20, distributionDays: 5, coverDays: 30, serviceZ: 0, minShelfPct: 0, defaultUnit: "box", units: {} };
const report = (extra: Partial<SupplierOrderReport> = {}): SupplierOrderReport => ({
  as_of: "2026-12-11", weeks: 8, from: "2026-11-21", to: "2026-12-10", days: 20, confirmed: true, shortened: true, complete_from: "2026-11-21",
  reason: "r", set_by: "x", set_at: null, can_set_history: true, can_edit: true, supplier: { id: "s1", name: "Поставщик" },
  hub: { id: "akt", code: "AKT", name: "Актобе" }, warehouses: [{ id: "akt", code: "AKT", name: "Актобе" }, { id: "ala", code: "ALA", name: "Алматы" }],
  settings, settings_reason: "r", settings_by: "x", settings_at: null,
  products: [{ product_id: "p1", sku: "P1", name: "Товар", brand: null, shelf_life_days: 365, box_pieces: "12", pallet_pieces: "600", truck_pieces: "19800" }],
  // Aktobe: 4 a day on 10 days of 20 — 40 pieces, squares 10 × 16 = 160: mean 2, deviation √(160/20 − 4) = 2. Almaty: 1 every
  // day — 20, squares 20: deviation 0; an order of 50 on 15.12.
  rows: [data("akt", { on_hand: "100", sold: "40", sold_sq: "160" }), data("ala", { on_hand: "30", sold: "20", sold_sq: "20", orders: [{ date: "2026-12-15", quantity: "50" }] })],
  batches: [], ...extra });

describe("supplier order: need over the warehouses", () => {
  it("one order for Aktobe and the warehouses served from it", () => {
    const [line] = orderLines(report(), settings);
    // Horizons: Aktobe 10 + 20 + 30 = 60 days; Almaty + 5 = 65.
    assert.deepEqual(line.warehouses.map(w => w.horizon), [60, 65]);
    // Aktobe: 2 × 60 = 120. Almaty: max(1 × 65, the order of 50) = 65. Need 185; there are 100 + 30 = 130; missing 55.
    assert.deepEqual(line.warehouses.map(w => w.need), [120, 65]);
    assert.equal(line.need, 185);
    assert.equal(line.available, 130);
    assert.equal(line.shortage, 55);
    // 55 / 12 = 4,58 → 5 boxes.
    assert.equal(line.recommendedUnits, 5);
    assert.equal(line.daily, 3);
    assert.deepEqual(line.warehouses.map(w => w.shortage), [20, 35], "where it is missing: Aktobe 20, Almaty 35");
  });

  it("safety stock: serviceZ × deviation × √horizon", () => {
    const [line] = orderLines(report(), { ...settings, serviceZ: 1.65 });
    // Aktobe: 1,65 × 2 × √60 = 25,562; Almaty: deviation 0. Missing 185 + 25,562 − 130 = 80,562 → 6,71 → 7 boxes.
    assert.equal(line.warehouses[0].safety, 25.562);
    assert.equal(line.warehouses[1].safety, 0);
    assert.equal(line.shortage, 80.562);
    assert.equal(line.recommendedUnits, 7);
  });

  it("deliveries by the end of the horizon count; later ones, late and unconfirmed ones do not", () => {
    const rows = [data("akt", { on_hand: "100", sold: "40", sold_sq: "160", inbound: [{ date: "2027-02-08", quantity: 24 }, { date: "2027-02-09", quantity: 600 }],
      inbound_overdue: "50", unconfirmed: "80" }), report().rows[1]];
    const [line] = orderLines(report({ rows }), settings);
    // Aktobe's horizon ends on 08.02.2027 (11.12 + 59): 24 count, 600 on 09.02 do not. Missing 55 − 24 = 31 → 3 boxes.
    assert.equal(line.inbound, 24);
    assert.equal(line.shortage, 31);
    assert.equal(line.recommendedUnits, 3);
    assert.match(line.notes.join("\n"), /без надёжной даты 50 шт\. — не считается[\s\S]*не подтверждено поставщиком 80 шт\. — не считается/);
  });

  it("a pallet multiple, nothing missing, stock that spoils", () => {
    const pallet = orderLines(report(), { ...settings, units: { p1: "pallet" } })[0];
    assert.equal(pallet.unit, "pallet");
    assert.equal(pallet.recommendedUnits, 1, "55 pieces → one pallet of 600");
    assert.equal(orderLines(report(), { ...settings, coverDays: 1 })[0].recommendedUnits, 0,
      "for one day: Aktobe 2 × 31 = 62, Almaty max(36, 50) = 50 — 112 of 130, nothing to order");
    // 100 in Aktobe expire on 20.12: at 2 a day 20 sell by then, 80 spoil and do not count: missing 55 + 80 = 135 → 12 boxes.
    const spoiling = orderLines(report({ batches: [{ product_id: "p1", warehouse_id: "akt", quantity: "100", expiry: "2026-12-20", manufactured: null }] }), settings)[0];
    assert.equal(spoiling.spoiled, 80);
    assert.equal(spoiling.shortage, 135);
    assert.equal(spoiling.recommendedUnits, 12);
    assert.match(spoiling.notes.join("\n"), /не успеет продаться до конца срока 80 шт\./);
  });

  it("no settings, history not confirmed, no box: no recommendation", () => {
    assert.match(orderLines(report({ settings: null }), settings)[0].blockers.join(), /Сохраните настройки поставщика/);
    assert.equal(orderLines(report({ settings: null }), settings)[0].recommendedUnits, null);
    assert.match(orderLines(report({ confirmed: false }), settings)[0].blockers.join(), /дату, с которой все продажи/);
    const noBox = report({ products: [{ ...report().products[0], box_pieces: null }] });
    assert.match(orderLines(noBox, settings)[0].blockers.join(), /сколько штук в коробе/);
  });
});

describe("supplier order: spoilage", () => {
  it("FEFO at the average sales", () => {
    // 100 until 20.12 at 2 a day: 10 days sell 20, 80 spoil.
    assert.equal(spoilage([{ quantity: 100, expiry: "2026-12-20", manufactured: null }], 365, 0, start, 60, 2), 80);
    // 30 until 15.12 and 50 until 25.12 at 5 a day: 11–15.12 sell 25 of the first, 5 spoil; 16–25.12 sell the 50.
    assert.equal(spoilage([{ quantity: 50, expiry: "2026-12-25", manufactured: null }, { quantity: 30, expiry: "2026-12-15", manufactured: null }], 365, 0, start, 30, 5), 5);
    // Full shelf life 13.08.2026–01.03.2027 = 200 days; below 40 % (80 days) from 11.12: sells today only, 5 of 100.
    assert.equal(spoilage([{ quantity: 100, expiry: "2027-03-01", manufactured: "2026-08-13" }], null, 40, start, 60, 5), 95);
    assert.equal(spoilage([{ quantity: 100, expiry: "2027-03-01", manufactured: "2026-08-13" }], null, 0, start, 60, 5), 0, "without a minimum it sells by expiry");
  });
});

describe("supplier order: totals and words", () => {
  it("pieces, pallets, trucks of the edited order", () => {
    const [line] = orderLines(report(), settings);
    // 7 boxes × 12 = 84 pieces: 84 / 600 = 0,14 pallet; 84 / 19 800 = 0,004 truck.
    assert.deepEqual(orderTotals([line], { p1: 7 }), { products: 1, pieces: 84, pallets: 0.14, trucks: 0.004, withoutPallet: 0, withoutTruck: 0 });
    assert.deepEqual(orderTotals([line], { p1: 0 }), { products: 0, pieces: 0, pallets: 0, trucks: 0, withoutPallet: 0, withoutTruck: 0 });
    assert.equal(trucksText(1.4), "1 полная машина и ещё одна на 40 %");
    assert.equal(trucksText(0.75), "машина на 75 %");
    assert.equal(trucksText(2), "2 полные машины");
    assert.equal(trucksText(0.004), "меньше 1 % машины");
    assert.equal(trucksText(5.5), "5 полных машин и ещё одна на 50 %");
    assert.equal(unitLabel("box", 5), "коробов");
    assert.equal(unitLabel("pallet", 2), "паллеты");
  });

  it("parameters and the days of one calculation", () => {
    assert.deepEqual(parseOrderParams({ supplier: "0B7C1D1E-0000-4000-8000-000000000001", weeks: "13", cover: "45" }),
      { supplier: "0b7c1d1e-0000-4000-8000-000000000001", weeks: 13, cover: 45 });
    assert.deepEqual(parseOrderParams({ supplier: "x", weeks: "5", cover: "0" }), { supplier: "", weeks: 8, cover: null });
    assert.equal(effectiveSettings({ settings }, 45).coverDays, 45);
    assert.equal(effectiveSettings({ settings }, null).coverDays, 30);
    assert.equal(effectiveSettings({ settings: null }).productionDays, 14, "the Автозаказ suggestion");
  });
});

describe("supplier order: what goes to the purchase plan", () => {
  it("the ordered lines with what the order showed", () => {
    const rows = [data("akt", { on_hand: "100", reserved: "30", sold: "40", sold_sq: "160" }), report().rows[1]];
    const lines = orderLines(report({ rows }), settings);
    // 7 boxes instead of the recommended 5; need 185, stock 130, reserve 30 (Aktobe), nothing on the way.
    assert.deepEqual(planLines(lines, { p1: 7 }), [{ productId: "p1", unit: "box", units: 7, recommendedUnits: 5, need: 185, stock: 130, reserved: 30, inbound: 0, safety: 0, spoiled: 0 }]);
    assert.deepEqual(planLines(lines, { p1: 0 }), [], "a line of zero is not sent");
    assert.deepEqual(planLines(orderLines(report({ settings: null }), settings), { p1: 5 }), [], "no line without a recommendation");
    // The horizon of the plan: 10 + 20 + 5 + 30 = 65 days.
    assert.equal(planHorizonDays(settings), 65);
  });
});
