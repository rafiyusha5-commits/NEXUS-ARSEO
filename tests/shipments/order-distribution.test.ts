import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { headerOrders, parseOrderDistribution, proportional, suggestParts, type DistributionRow } from "../../src/lib/shipments/order-distribution.ts";

// Synthetic values only: no real products, articles, orders or companies.
const CODES = ["AB-50", "Cd-12", "Cd-13", "EF-06", "GH-11"];
const sheet = [
  [],
  ["", "Art", "TRUCK #1", "AB-50", "Cd12, 13", "EF-06", "GH-11", "TOTAL, pal", "TOTAL, EUR", "Loading date"],
  ["", 100001, "Синтетика 1", "5,00", "", "", "", 5],
  ["", "100002", "Синтетика 2", 5, 6, "", "", 11],
  ["", "100003", "Синтетика 3", 1, "", "", "", 1],
  ["", "100003", "Синтетика 3", "", "", 1, "", 1],
  ["", "100001", "Синтетика 1", "", "", "", 1, 1],
  ["", "100 004", "Синтетика 4", "", "", "", 0.53, 0.53],
  ["", "", "TOTAL, pal", 11, 6, 1, 1.53, 19.53, 12345.6, "01.01.2027"],
  [],
  ["", "Art", "TRUCK #2", "AB-50", "Cd12, 13", "EF-06", "GH-11", "TOTAL, pal"],
  ["", "100001", "Синтетика 1", 12, 19, "", "", 31],
  ["", "", "TOTAL, pal", 12, 19, 0, 0, 31],
  [],
  ["", "", "GRAND TOTAL, pal", 23, 25, 1, 1.53, 50.53],
];

describe("«Распределение заказов»", () => {
  it("reads the orders a column names, one or two of them", () => {
    assert.deepEqual(headerOrders("Cd12, 13", CODES), ["Cd-12", "Cd-13"]);
    assert.deepEqual(headerOrders("EF-06", CODES), ["EF-06"]);
    assert.deepEqual(headerOrders("ef6", CODES), ["EF-06"]);
    assert.deepEqual(headerOrders("Cdx12", CODES), ["Cd-12"]);
    assert.deepEqual(headerOrders("AB-500", CODES), []);
    assert.deepEqual(headerOrders("TOTAL, pal", CODES), []);
    assert.deepEqual(headerOrders("13", CODES), [], "a bare number has no letters to take");
  });

  it("reads every truck block up to its total", () => {
    const trucks = parseOrderDistribution(sheet, CODES);
    assert.deepEqual(trucks.map(truck => [truck.number, truck.unit, truck.columns.map(column => column.orders.join("+")), truck.rows.length]),
      [[1, "пал", ["AB-50", "Cd-12+Cd-13", "EF-06", "GH-11"], 6], [2, "пал", ["AB-50", "Cd-12+Cd-13", "EF-06", "GH-11"], 1]]);
    assert.deepEqual(trucks[0].rows[0], { sku: "100001", name: "Синтетика 1", amounts: [5, 0, 0, 0] });
    assert.deepEqual(trucks[0].rows[5], { sku: "100004", name: "Синтетика 4", amounts: [0, 0, 0, 0.53] });
    assert.deepEqual(parseOrderDistribution(sheet, ["ZZ-1"]), [], "no column of the shipment's orders");
    assert.deepEqual(parseOrderDistribution([["Заказ, шт", "Приход"]], CODES), []);
  });

  it("splits a quantity in proportion, adding up exactly", () => {
    assert.deepEqual(proportional(44000, [5, 6]), [20000, 24000]);
    assert.deepEqual(proportional(8064, [5, 1]), [6720, 1344]);
    assert.deepEqual(proportional(10, [1, 1, 1]), [4, 3, 3]);
    assert.deepEqual(proportional(7.5, [1, 2]), [2.5, 5]);
    assert.deepEqual(proportional(5, [0, 0]), [0, 0]);
  });

  it("suggests the parts of each invoice line of the truck", () => {
    const [truck] = parseOrderDistribution(sheet, CODES);
    const byArticle: Record<string, string> = { "100001": "p1", "100002": "p2", "100003": "p3", "100004": "p4" };
    const productOf = (row: DistributionRow) => byArticle[row.sku] ?? null;
    const parts = suggestParts([
      { key: "e:1", productId: "p2", quantity: 44000 },
      { key: "e:2", productId: "p3", quantity: 7105 },
      { key: "e:3", productId: "p1", quantity: 8064 },
      { key: "e:7", productId: "p3", quantity: 7105 },
      { key: "e:8", productId: "p4", quantity: 384 },
      { key: "e:9", productId: "p4", quantity: 10 },
      { key: "e:10", productId: "p5", quantity: 10 },
    ], truck, productOf);
    const plain = (key: string) => parts.get(key)?.map(part => [part.orders.join("+"), part.quantity]);
    assert.deepEqual(plain("e:1"), [["AB-50", 20000], ["Cd-12+Cd-13", 24000]]);
    assert.deepEqual(plain("e:2"), [["AB-50", 7105]], "two lines of a product pair with its two rows in order");
    assert.deepEqual(plain("e:7"), [["EF-06", 7105]]);
    assert.deepEqual(plain("e:3"), [["AB-50", 6720], ["GH-11", 1344]], "one line takes every row of its product");
    assert.equal(parts.get("e:8"), undefined, "two lines, one row: nothing is guessed");
    assert.equal(parts.get("e:10"), undefined, "not in the table");
  });
});
