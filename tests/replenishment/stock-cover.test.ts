import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { countStates, coverHref, coverLines, coverText, parseCoverParams, perDay, project, type CoverData, type CoverReport } from "../../src/lib/replenishment/stock-cover.ts";
import { pageContext } from "../../src/lib/agent/page-context.ts";

// «Хватит ли товара» (202612110100): when the product runs out. Hand calculations next to every check; today is 11.12.
const asOf = "2026-12-11";
const data = (extra: Partial<CoverData> = {}): CoverData => ({
  warehouse_id: "w1", on_hand: "0", reserved: "0", unusable: "0", nearest_expiry: null, inbound: [], inbound_overdue: "0",
  inbound_undated: "0", unconfirmed: "0", orders: [], sold: "0", sale_days: 0, uom_unknown: false, ...extra });
const window = { as_of: asOf, days: 56 };

describe("stock cover projection", () => {
  it("average sales only: 100 pieces at 56 sold in 56 days (1 a day) last 100 days and run out on the 101st", () => {
    const p = project(data({ on_hand: "100", sold: "56" }), window, 56);
    // Day k needs k pieces; day 101 (11.12 + 100 = 21.03.2027) needs 101 > 100.
    assert.equal(p.daily, 1);
    assert.equal(p.coverDays, 100);
    assert.equal(p.runsOutOn, "2027-03-21");
    assert.equal(p.state, "ok", "100 days is longer than 8 weeks");
    assert.equal(project(data({ on_hand: "100", sold: "56" }), window, 15 * 7).state, "soon", "inside 15 weeks, nothing on the way");
    assert.equal(coverText(p), "на 100 дней, закончится 21.03.2027");
  });

  it("open orders count when they are larger than the average", () => {
    // 50 on hand, 1 a day, an order of 45 on 13.12: day 3 needs max(3, 45) = 45 ≤ 50; day 51 needs 51 > 50.
    const p = project(data({ on_hand: "50", sold: "56", orders: [{ date: "2026-12-13", quantity: "45" }] }), window, 13 * 7);
    assert.equal(p.coverDays, 50);
    assert.equal(p.runsOutOn, "2027-01-30");
    assert.equal(p.orders, 45);
  });

  it("a delivery on its date keeps the stock; a delivery after the stock runs out is a gap", () => {
    // 10 on hand, 2 a day (112 in 56 days), 100 arrive on 14.12 (day 4): available 110 from day 4; day 56 needs 112 > 110.
    const kept = project(data({ on_hand: "10", sold: "112", inbound: [{ date: "2026-12-14", quantity: 100 }] }), window, 13 * 7);
    assert.equal(kept.coverDays, 55);
    assert.equal(kept.runsOutOn, "2027-02-04");
    assert.equal(kept.state, "soon");
    // The same 100 arriving on 21.12 (day 11): day 6 (16.12) needs 12 > 10 — runs out before the delivery.
    const gap = project(data({ on_hand: "10", sold: "112", inbound: [{ date: "2026-12-21", quantity: 100 }] }), window, 8 * 7);
    assert.equal(gap.coverDays, 5);
    assert.equal(gap.runsOutOn, "2026-12-16");
    assert.equal(gap.nextArrival, "2026-12-21");
    assert.equal(gap.state, "gap");
    assert.equal(coverText(gap), "на 5 дней, закончится 16.12.2026; следующий приход 21.12.2026");
  });

  it("nothing to sell today is «нет в наличии»; an arrived vehicle today counts", () => {
    const out = project(data({ on_hand: "0", sold: "56" }), window, 56);
    assert.equal(out.state, "out");
    assert.equal(out.coverDays, 0);
    assert.equal(coverText(out), "нет сейчас");
    // 30 arrive today: day 31 needs 31 > 30.
    const arrived = project(data({ on_hand: "0", sold: "56", inbound: [{ date: asOf, quantity: "30" }] }), window, 56);
    assert.equal(arrived.coverDays, 30);
    assert.equal(arrived.state, "soon");
    // Stock that does not cover today's orders is not «нет в наличии»: 5 on hand, an order of 12 today.
    const short = project(data({ on_hand: "5", orders: [{ date: asOf, quantity: "12" }] }), window, 56);
    assert.equal(short.state, "soon");
    assert.equal(coverText(short), "меньше чем на день");
  });

  it("no demand, an unknown history, units without pieces, more than a year", () => {
    assert.equal(project(data({ on_hand: "10" }), window, 56).state, "idle");
    assert.equal(project(data({ on_hand: "10" }), { as_of: asOf, days: 0 }, 56).state, "unknown");
    assert.equal(project(data({ on_hand: "10", sold: "5", uom_unknown: true }), window, 56).state, "conversion");
    // 1000 at 1 a day: 365 days are not enough to run out.
    const long = project(data({ on_hand: "1000", sold: "56" }), window, 56);
    assert.equal(long.state, "ok");
    assert.equal(long.runsOutOn, null);
    assert.equal(coverText(long), "больше года");
    assert.equal(perDay(0.05), "меньше 0,1 в день");
    assert.equal(perDay(1.25), "1,3 в день");
  });
});

describe("stock cover list", () => {
  const info = (sku: string, extra: Partial<CoverReport["rows"][number]> = {}) => ({
    product_id: `p-${sku}`, sku, name: `Товар ${sku}`, brand: null, status: "active", shelf_life_days: 365, box_pieces: "12",
    supplier_id: "s1", supplier: "Поставщик", articles: [] as string[], barcodes: [] as string[], ...data(), ...extra });
  const report = {
    as_of: asOf, weeks: 8, from: "2026-10-16", to: "2026-12-10", days: 56, confirmed: true, shortened: false,
    complete_from: "2026-10-01", reason: "r", set_by: "x", set_at: null, can_set_history: true,
    warehouses: [{ id: "w1", code: "ALA", name: "Алматы" }], suppliers: [{ id: "s1", name: "Поставщик" }],
    rows: [
      info("A-OK", { on_hand: "1000", sold: "56" }),
      info("B-GAP", { on_hand: "10", sold: "112", inbound: [{ date: "2026-12-21", quantity: 100 }] }),
      info("C-OUT", { on_hand: "0", sold: "56", articles: ["FZ-1001"] }),
      info("D-SOON", { on_hand: "20", sold: "56", supplier_id: "s2" }),
      info("E-IDLE", { on_hand: "5" }),
    ],
  } as CoverReport;

  it("needing attention first: out, gap, soon; ok and idle only under «все»", () => {
    const filters = parseCoverParams({});
    assert.deepEqual(coverLines(report, filters).map(x => x.sku), ["C-OUT", "B-GAP", "D-SOON"]);
    assert.deepEqual(coverLines(report, { ...filters, show: "all" }).map(x => x.sku), ["C-OUT", "B-GAP", "D-SOON", "A-OK", "E-IDLE"]);
    assert.deepEqual(countStates(coverLines(report, { ...filters, show: "all" })), { out: 1, gap: 1, soon: 1, conversion: 0, ok: 1, unknown: 0, idle: 1 });
  });

  it("an article finds the product in any state; supplier filter", () => {
    const filters = parseCoverParams({ q: "fz-1001" });
    assert.deepEqual(coverLines(report, filters).map(x => x.sku), ["C-OUT"], "the supplier's article");
    assert.deepEqual(coverLines(report, parseCoverParams({ q: "A-OK" })).map(x => x.sku), ["A-OK"], "our article, even when it lasts");
    assert.deepEqual(coverLines(report, parseCoverParams({ supplier: "s2", show: "all" })).map(x => x.sku), ["D-SOON"]);
  });

  it("parameters and addresses", () => {
    assert.deepEqual(parseCoverParams({ weeks: "5", horizon: "26", show: "x" }), { q: "", supplier: "", warehouse: "", show: "attention", weeks: 8, horizon: 26 });
    assert.equal(coverHref(parseCoverParams({ q: "401901", weeks: "13" }), { show: "all" }), "/replenishment/stock?q=401901&show=all&weeks=13");
    assert.equal(coverHref(parseCoverParams({}), {}), "/replenishment/stock");
    assert.deepEqual(pageContext("/replenishment/stock?q=1"), { label: "Хватит ли товара: запас по товарам и складам" });
    assert.deepEqual(pageContext("/replenishment/stock/0b7c1d1e-0000-4000-8000-000000000001"),
      { label: "Хватит ли товара: карточка товара", section: "products", id: "0b7c1d1e-0000-4000-8000-000000000001" });
  });
});
