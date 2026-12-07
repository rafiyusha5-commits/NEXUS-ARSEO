import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { filterRows, parseRhythmParams, rhythmReason, usualText, type RhythmReport, type RhythmRow } from "../../src/lib/sales/order-rhythm.ts";
import { pageContext } from "../../src/lib/agent/page-context.ts";

const row = (state: RhythmRow["state"], extra: Partial<RhythmRow> = {}): RhythmRow => ({
  customer_id: `id-${state}`, customer: state, state, order_days: 5, first_order: "2026-07-10", last_order: "2026-11-09", days_since: 28,
  usual_days: "14.0", expected_on: "2026-11-23", times_usual: "2.0", avg_order_kzt: "1", month_kzt: "1", incomplete: false, draft_on: null,
  manager_id: "me", manager: "Я", ...extra });
const report = { rows: [row("stopped"), row("late", { manager_id: "other" }), row("draft"), row("ok"), row("few_orders")] } as RhythmReport;

describe("customers who stopped ordering", () => {
  it("shows who needs attention by default and the customers of the employee on request", () => {
    assert.deepEqual(parseRhythmParams({}), { show: "attention", mine: false });
    assert.deepEqual(parseRhythmParams({ show: "all", mine: "1" }), { show: "all", mine: true });
    assert.deepEqual(parseRhythmParams({ show: "drop", mine: "yes" }), { show: "attention", mine: false });
    assert.deepEqual(filterRows(report, "attention", null).map(item => item.state), ["stopped", "late"]);
    assert.deepEqual(filterRows(report, "attention", "me").map(item => item.state), ["stopped"]);
    assert.equal(filterRows(report, "all", null).length, 5);
  });
  it("says the rhythm and the reason in words", () => {
    assert.equal(usualText(row("late")), "раз в 14 дней");
    assert.equal(usualText(row("late", { usual_days: "1.0" })), "раз в 1 день");
    assert.equal(usualText(row("late", { usual_days: "3.0" })), "раз в 3 дня");
    assert.equal(usualText(row("late", { usual_days: "10.5" })), "раз в 10,5 дня");
    assert.equal(usualText(row("few_orders", { usual_days: null })), "—");
    assert.equal(rhythmReason(row("late")), "последний заказ 09.11.2026, 28 дней назад — в 2 раза дольше обычного; ждали к 23.11.2026");
    assert.match(rhythmReason(row("stopped", { times_usual: "11.0", days_since: 110 })), /110 дней назад — в 11 раз дольше/);
    assert.match(rhythmReason(row("stopped", { times_usual: "6.6", days_since: 46 })), /46 дней назад — в 6,6 раза дольше/);
    assert.match(rhythmReason(row("late", { times_usual: "22.0", days_since: 21 })), /21 день назад — в 22 раза дольше/);
    assert.equal(rhythmReason(row("draft", { draft_on: "2026-12-05" })), "последний заказ 09.11.2026, 28 дней назад; черновик нового заказа от 05.12.2026");
    assert.equal(rhythmReason(row("few_orders", { order_days: 2 })), "последний заказ 09.11.2026, 28 дней назад; заказов: 2 — ритм пока не известен");
  });
  it("is a page the assistant knows", () => {
    assert.deepEqual(pageContext("/sales/lapsed-customers?mine=1"), { label: "Клиенты, которые перестали заказывать" });
  });
});
