import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { TABS, differenceText, parseTradeParams, periodName, promoVerdict } from "../../src/lib/trade-spend/labels.ts";

// Trade spend of customers (202612051000): the page's parameters and wording; the figures are tested in SQL.
describe("trade spend page", () => {
  it("opens the profit of the current month by default and keeps a valid tab and period", () => {
    assert.deepEqual(parseTradeParams({}, "2026-12-05"), { tab: "profit", from: "2026-12-01", to: "2026-12-05" });
    assert.deepEqual(parseTradeParams({ tab: "accruals", from: "2026-10-01", to: "2026-12-31" }, "2026-12-05"),
      { tab: "accruals", from: "2026-10-01", to: "2026-12-31" });
    assert.deepEqual(parseTradeParams({ tab: "drop table", from: "1.10.2026", to: "2026-11-30" }, "2026-12-05"),
      { tab: "profit", from: "2026-11-30", to: "2026-12-01" }, "an unknown tab and a malformed date fall back to the defaults");
    assert.deepEqual(parseTradeParams({ tab: "terms", from: "2026-12-31", to: "2026-12-01" }, "2026-12-05"),
      { tab: "terms", from: "2026-12-01", to: "2026-12-31" }, "a reversed period is turned round");
  });

  it("names months and quarters the way they are said", () => {
    assert.equal(periodName("month", "2026-12-01"), "Декабрь 2026");
    assert.equal(periodName("month", "2027-01-01"), "Январь 2027");
    assert.deepEqual(["2026-01-01", "2026-04-01", "2026-07-01", "2026-10-01"].map(start => periodName("quarter", start)),
      ["I квартал 2026", "II квартал 2026", "III квартал 2026", "IV квартал 2026"]);
  });

  it("explains the difference between the chain's invoice and the accrual", () => {
    assert.equal(differenceText({ invoiced: "0", accrual_gross: "54600.00", difference: "-54600.00", finished: true }), "сеть ещё не выставила");
    assert.equal(differenceText({ invoiced: "0", accrual_gross: "54600.00", difference: "-54600.00", finished: false }), "период не закончен");
    assert.equal(differenceText({ invoiced: "54000.00", accrual_gross: "54600.00", difference: "-600.00", finished: true }), "сеть выставила меньше");
    assert.equal(differenceText({ invoiced: "55000.00", accrual_gross: "54600.00", difference: "400.00", finished: true }), "сеть выставила больше");
    assert.equal(differenceText({ invoiced: "54600.00", accrual_gross: "54600.00", difference: "0.00", finished: true }), "совпадает");
  });

  it("says whether a promotion paid off only when its profit and costs are known", () => {
    assert.equal(parseTradeParams({ tab: "promo" }, "2026-12-05").tab, "promo");
    assert.deepEqual(TABS.map(([key]) => key), ["profit", "promo", "accruals", "terms", "payments"]);
    assert.equal(promoVerdict({ result: null, costs: "33214.29", finished: true }), null, "no profit rights or no complete lines: no verdict");
    assert.equal(promoVerdict({ result: "31785.71", costs: "33214.29", finished: true }), "окупилась");
    assert.equal(promoVerdict({ result: "-1500.00", costs: "33214.29", finished: true }), "не окупилась");
    assert.equal(promoVerdict({ result: "0.00", costs: "33214.29", finished: true }), "окупилась", "break-even counts as paid off");
    assert.equal(promoVerdict({ result: "31785.71", costs: "33214.29", finished: false }), "пока окупается");
    assert.equal(promoVerdict({ result: "-1500.00", costs: "33214.29", finished: false }), "пока не окупается");
    assert.equal(promoVerdict({ result: "65000.00", costs: "0", finished: true }), "затрат по акции нет");
    assert.equal(promoVerdict({ result: "65000.00", costs: "0", finished: false }), "акция идёт, затрат пока нет");
  });
});
