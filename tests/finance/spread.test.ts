import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { spreadExpense, unitChange, type SpreadItem } from "../../src/lib/finance/spread.ts";

const item = (id: string, part: Partial<SpreadItem> = {}): SpreadItem => ({ id, sku: id.toUpperCase(), name: `Товар ${id}`, quantity: 100, weight: 1, volume: 0.01, price: 2, ...part });
const sums = (total: number, items: SpreadItem[], method: Parameters<typeof spreadExpense>[2]) => Object.fromEntries(spreadExpense(total, items, method).parts.map(part => [part.sku, part.sum]));

describe("an expense before it is spread", () => {
  it("divides by quantity, weight, volume or value of what came", () => {
    const items = [item("a"), item("b", { quantity: 300, weight: 0.5, volume: 0.03, price: 10 })];
    assert.deepEqual(sums(1000, items, "by_quantity"), { A: 250, B: 750 });
    assert.deepEqual(sums(1000, items, "by_weight"), { A: 400, B: 600 });
    assert.deepEqual(sums(1000, items, "by_volume"), { A: 100, B: 900 });
    assert.deepEqual(sums(1600, items, "by_value"), { A: 100, B: 1500 });
  });

  it("gives the last kopeck to the last line by id, as the database does", () => {
    const { parts } = spreadExpense(100, [item("c"), item("a"), item("b")], "by_quantity");
    assert.deepEqual(Object.fromEntries(parts.map(part => [part.sku, part.sum])), { A: 33.33, B: 33.33, C: 33.34 });
    assert.equal(parts[0].sku, "C", "the largest first");
    assert.equal(spreadExpense(2580084.35, [item("a", { quantity: 7 }), item("b", { quantity: 11 }), item("c", { quantity: 13 })], "by_quantity").parts.reduce((sum, part) => sum + Math.round(part.sum * 100), 0), 258008435);
  });

  it("joins the lines of one product and leaves out what did not come", () => {
    assert.deepEqual(sums(900, [item("a", { sku: "X" }), item("b", { sku: "X" }), item("c"), item("d", { quantity: 0, weight: null })], "by_weight"), { X: 600, C: 300 });
    assert.deepEqual(spreadExpense(900, [item("a", { quantity: 0 })], "by_quantity"), { parts: [], missing: [] });
  });

  it("names the products that lack what the method needs", () => {
    const items = [item("b", { weight: null }), item("a", { weight: 0 }), item("c")];
    assert.deepEqual(spreadExpense(900, items, "by_weight"), { parts: [], missing: ["A", "B"] });
    assert.deepEqual(spreadExpense(900, items, "by_quantity").missing, []);
    assert.deepEqual(spreadExpense(900, [item("a", { price: null })], "by_value").missing, ["A"]);
  });
});

describe("the cost of a unit against the last one", () => {
  it("asks to check a change of 10 % and more", () => {
    assert.deepEqual(unitChange(110, 100), { percent: 10, big: true });
    assert.deepEqual(unitChange(109.94, 100), { percent: 9.9, big: false });
    assert.deepEqual(unitChange(85, 100), { percent: -15, big: true });
    assert.deepEqual(unitChange(100, 100), { percent: 0, big: false });
    assert.deepEqual([unitChange(100, null), unitChange(100, 0), unitChange(100, undefined)], [null, null, null]);
  });
});
