import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  amounts, canLeave, groupShortages, outcome, parseShortageLines, parseShortageParams, quantityText, splitResultText, type ShortageRow,
} from "../../src/lib/sales/order-shortage.ts";
import { pageContext } from "../../src/lib/agent/page-context.ts";

// Numbers are written with the no-break spaces of ru-RU.
const plain = (value: string) => value.replace(/[\u00a0\u202f]/g, " ");

const packaging = [{ uom: "piece", units_per_parent: 1 }, { uom: "box", units_per_parent: "12" }, { uom: "pallet", units_per_parent: 960 }];
const balance = (uom: string, quantity: number, extra = {}) => ({ product_id: "p", uom, quantity_available: quantity, expiry_date: "2027-06-01", batch_status: "available", ...extra });
const item = (uom: string, quantity: number, reservations: { status: string; quantity: number; sale_quantity: number | null }[] = []) => ({ product_id: "p", uom, quantity, reservations });

describe("how much of a line can leave now", () => {
  const can = (line: ReturnType<typeof item>, balances: ReturnType<typeof balance>[]) => canLeave(line, balances, packaging, "2027-01-20");
  it("counts the free stock of good batches, whole units of the order", () => {
    assert.equal(can(item("piece", 150), [balance("piece", 60), balance("piece", 40)]), 100);
    assert.equal(can(item("piece", 150), [balance("piece", 500)]), 150, "never more than ordered");
    assert.equal(can(item("piece", 150), []), 0);
    assert.equal(can(item("box", 100), [balance("piece", 970)]), 80, "970 pieces are 80 whole boxes of 12");
    assert.equal(can(item("piece", 2000), [balance("pallet", 1), balance("box", 2)]), 984);
  });
  it("skips expired and blocked batches, other products and units without packaging", () => {
    assert.equal(can(item("piece", 50), [balance("piece", 30, { expiry_date: "2027-01-19" }), balance("piece", 20, { batch_status: "blocked" }), balance("piece", 5, { product_id: "q" })]), 0);
    assert.equal(can(item("piece", 50), [balance("piece", 30, { expiry_date: "2027-01-20" })]), 30, "the last day still leaves");
    assert.equal(can(item("piece", 50), [balance("truck", 1)]), 0);
    assert.equal(can(item("truck", 1), [balance("piece", 1000)]), 0);
  });
  it("adds what the line already holds", () => {
    assert.equal(can(item("box", 10, [{ status: "active", quantity: 72, sale_quantity: 6 }, { status: "cancelled", quantity: 48, sale_quantity: 4 }]), [balance("piece", 24)]), 8);
    assert.equal(can(item("box", 10, [{ status: "active", quantity: 10, sale_quantity: null }]), []), 10, "a full reservation is enough");
  });
});

describe("the form", () => {
  const id = "ef600000-0000-4000-8000-000000000001";
  it("turns the choice into a decision and a reason", () => {
    assert.deepEqual(parseShortageLines(JSON.stringify([{ item_id: id, quantity: 150, left: 100, choice: "later" }, { item_id: id, quantity: 20, left: 0, choice: "out_of_stock" }])), [
      { item_id: id, quantity: 150, left: 100, decision: "later", reason: null }, { item_id: id, quantity: 20, left: 0, decision: "closed", reason: "out_of_stock" }]);
  });
  it("refuses a broken form", () => {
    const one = { item_id: id, quantity: 150, left: 100, choice: "later" };
    for (const raw of ["", "{}", "[]", "[null]", JSON.stringify([{ ...one, item_id: "x" }]), JSON.stringify([{ ...one, left: "100" }]), JSON.stringify([{ ...one, left: null }]),
      JSON.stringify([{ ...one, choice: "toString" }]), JSON.stringify(Array(501).fill(one))]) assert.equal(parseShortageLines(raw), null, raw.slice(0, 60));
  });
  it("says what was done and what is still missing", () => {
    assert.equal(splitResultText({ remainder_number: "SO-2026-000124", unreserved: [] }), "В заказе осталось то, что отгружаем сейчас, товар зарезервирован. Остаток — заказ SO-2026-000124.");
    assert.equal(splitResultText({ remainder_number: null, unreserved: [{ sku: "A-1", message: "Недостаточный доступный остаток: не хватает 5 шт." }] }),
      "В заказе осталось то, что отгружаем сейчас. Не зарезервировано: A-1 — Недостаточный доступный остаток: не хватает 5 шт.");
    assert.match(splitResultText({ unreserved: Array(5).fill({ sku: "A", message: "нет" }) }), / и ещё 2$/);
    assert.equal(plain(quantityText("1200.500", "box")), "1 200,5 кор.");
  });
});

const row = (extra: Partial<ShortageRow>): ShortageRow => ({
  id: "1", date: "2026-12-23", sale_id: "s1", sale_number: "SO-2026-000101", sale_status: "shipped", customer_id: "c1", customer: "Сеть А", product_id: "p1", sku: "A-1", product: "Товар 1",
  uom: "box", ordered: "100.000", left: "80.000", short: "20.000", amount: "50000.00", currency: "KZT", decision: "later", reason: null, note: null, delivered: "0", waiting: "20.000",
  remainder_id: "r1", remainder_number: "SO-2026-000124", remainder_status: "draft", remainder_date: "2027-01-10", employee: "Сотрудник", ...extra });

describe("«Недопоставки»", () => {
  const waiting = row({});
  const delivered = row({ id: "2", delivered: "20.000", waiting: "0" });
  const part = row({ id: "3", sale_id: "s2", delivered: "5.000", waiting: "0" });
  const closed = row({ id: "4", customer_id: "c2", customer: "Сеть Б", product_id: "p2", sku: "B-2", uom: "piece", short: "300.000", decision: "closed", reason: "out_of_stock", waiting: "0", amount: "120.00", currency: "EUR" });
  const refused = row({ id: "5", customer_id: "c2", customer: "Сеть Б", decision: "closed", reason: "customer_refused", waiting: "0", amount: null });
  it("says what became of the rest", () => {
    assert.deepEqual([waiting, delivered, part, closed, refused].map(outcome), ["waiting", "delivered", "part", "closed", "refused"]);
    assert.equal(outcome(row({ delivered: "15.000", waiting: "5.000" })), "waiting", "something is still to be brought");
  });
  it("adds money by currency and counts rows without a price", () => {
    const sum = amounts([waiting, delivered, closed, refused]);
    assert.deepEqual([plain(sum.text), sum.unpriced], ["100 000 KZT + 120 EUR", 1]);
    assert.equal(amounts([]).text, "—");
  });
  it("groups by buyer and by product; what the buyer refused is not our shortage", () => {
    const buyers = groupShortages([waiting, delivered, part, closed, refused], "customers");
    assert.deepEqual(buyers.map(group => [group.name, group.orders, group.quantity, plain(group.money)]), [["Сеть А", 2, "60 кор.", "150 000 KZT"], ["Сеть Б", 1, "300 шт.", "120 EUR"]]);
    assert.deepEqual(buyers[1].counts, { waiting: 0, delivered: 0, part: 0, refused: 1, closed: 1 });
    assert.deepEqual(groupShortages([waiting, closed, refused], "products").map(group => [group.name, group.rows.length, group.quantity]), [["A-1 · Товар 1", 2, "20 кор."], ["B-2 · Товар 1", 1, "300 шт."]]);
  });
  it("reads the period of the page: 90 days by default", () => {
    assert.deepEqual(parseShortageParams({}, "2026-12-23"), { view: "list", from: "2026-09-25", to: "2026-12-23" });
    assert.deepEqual(parseShortageParams({ view: "products", from: "2026-12-10", to: "2026-12-01" }, "2026-12-23"), { view: "products", from: "2026-12-01", to: "2026-12-10" });
    assert.equal(parseShortageParams({ view: "x", from: "1 января" }, "2026-12-23").from, "2026-09-25");
  });
  it("is known to the assistant", () => assert.deepEqual(pageContext("/sales/shortages?view=customers"), { label: "Недопоставки покупателям" }));
});
