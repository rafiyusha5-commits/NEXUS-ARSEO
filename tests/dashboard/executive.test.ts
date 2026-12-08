import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { attention, change, dashboardMonth, DASHBOARD_TILES, shiftMonth, tileLevel, type DashboardTile } from "../../src/lib/dashboard/executive.ts";

describe("executive dashboard: month", () => {
  it("takes YYYY-MM, never a future month, else the current one", () => {
    assert.equal(dashboardMonth(undefined, "2026-11-28"), "2026-11-01");
    assert.equal(dashboardMonth("2026-09", "2026-11-28"), "2026-09-01");
    assert.equal(dashboardMonth("2027-01", "2026-11-28"), "2026-11-01");
    assert.equal(dashboardMonth("2026-13", "2026-11-28"), "2026-11-01");
    assert.equal(dashboardMonth("../x", "2026-11-28"), "2026-11-01");
    assert.equal(shiftMonth("2026-01-01", -1), "2025-12");
    assert.equal(shiftMonth("2026-11-01", 1), "2026-12");
  });
});

describe("executive dashboard: wording", () => {
  it("compares with the previous month only when there is a base", () => {
    assert.equal(change("110", "100"), "+10% к прошлому месяцу");
    assert.equal(change("85", "100"), "−15% к прошлому месяцу");
    assert.equal(change("100.2", "100"), "на уровне прошлого месяца");
    assert.equal(change("0", "0"), "как в прошлом месяце");
    assert.equal(change("50", "0"), null);
    assert.equal(change(null, "10"), null);
  });

  it("lists what needs attention; a failed tile is named, never read as zero", () => {
    const tiles: DashboardTile[] = [
      { tile: "cash", status: "ok", month: "2026-11-01", previous_month: "2026-10-01", incomplete: false, link: "/finance/cash",
        currencies: [], nearest: { currency: "EUR", date: "2026-12-10", week: "2026-12-07" }, receivables: true, goods: true },
      { tile: "shipments", status: "error" },
      { tile: "decisions", status: "ok", month: "2026-11-01", previous_month: "2026-10-01", incomplete: false, link: "/notifications",
        approvals: 0, price_reviews: 0, blocked_orders: 0, tasks_overdue: null, unpriced_orders: null, total: 0 },
      { tile: "customers", status: "ok", month: "2026-11-01", previous_month: "2026-10-01", incomplete: false, link: "/sales/lapsed-customers",
        stopped: 2, late: 1, month_kzt: "811733.33", top: [] },
    ];
    assert.deepEqual(attention(tiles), ["Кассовый разрыв в EUR с 10.12", "Поставки: нет данных", "Клиентов перестали заказывать: 2"]);
    assert.equal(DASHBOARD_TILES.length, 8);
  });

  it("says the state of a tile in a word; only a deviation is coloured and opens the details", () => {
    const base = { status: "ok" as const, month: "2026-11-01", previous_month: "2026-10-01", incomplete: false, link: "/" };
    const shelf = (expired: string, urgent: string): DashboardTile => ({ ...base, tile: "shelf_life", amounts: true,
      risk: { expired_kzt: null, critical_kzt: null, warning_kzt: null, expired_pieces: expired, critical_pieces: "0", warning_pieces: "0", urgent_kzt: null, urgent_pieces: urgent, incomplete: 0 },
      losses: { cost_kzt: null, pieces: "0", lines: 0, incomplete_lines: 0 }, previous: { cost_kzt: null, pieces: "0" } });
    assert.deepEqual(tileLevel({ tile: "cash", status: "error" }), { level: "none", state: "нет данных" });
    assert.deepEqual(tileLevel({ ...base, tile: "cash", currencies: [], nearest: { currency: "EUR", date: "2026-12-10", week: "2026-12-07" }, receivables: true, goods: true }),
      { level: "bad", state: "разрыв" });
    assert.deepEqual(tileLevel({ ...base, tile: "cash", currencies: [], nearest: null, receivables: true, goods: true }), { level: "ok", state: "в норме" });
    assert.deepEqual(tileLevel(shelf("3", "10")), { level: "bad", state: "есть просрочка" });
    assert.deepEqual(tileLevel(shelf("0", "10")), { level: "warn", state: "внимание" });
    assert.deepEqual(tileLevel(shelf("0", "0")), { level: "ok", state: "в норме" });
    assert.deepEqual(tileLevel({ ...base, tile: "payables", goods: true, overdue_kzt: "0", due_14_kzt: "0",
      currencies: [{ currency: "EUR", overdue: "0.00", due_14: "1", rest: "0", overdue_kzt: "0", due_14_kzt: "1" }] }), { level: "ok", state: "в норме" });
    assert.deepEqual(tileLevel({ ...base, tile: "decisions", approvals: 1, price_reviews: 0, blocked_orders: 0, tasks_overdue: null, unpriced_orders: null, total: 1 }),
      { level: "warn", state: "ждут: 1" });
    assert.deepEqual(tileLevel({ ...base, tile: "shipments", active: 3, late: 0, in_transit: 1, vehicles_on_road: 1, stages_late: 0, stages_blocked: 1 }),
      { level: "warn", state: "есть блокировки" });
    const customers = (stopped: number, late: number): DashboardTile => ({ ...base, tile: "customers", stopped, late, month_kzt: "0", top: [] });
    assert.deepEqual(tileLevel(customers(2, 1)), { level: "warn", state: "перестали: 2" });
    assert.deepEqual(tileLevel(customers(0, 1)), { level: "warn", state: "задерживаются: 1" });
    assert.deepEqual(tileLevel(customers(0, 0)), { level: "ok", state: "в норме" });
    assert.deepEqual(tileLevel({ ...base, tile: "shipments", active: 3, late: 2, in_transit: 1, vehicles_on_road: 1, stages_late: 1, stages_blocked: 1 }),
      { level: "warn", state: "опоздание" });
  });
});
