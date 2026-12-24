import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { expenseGroups, expenseState, expenseStep, filterOf, financeHref, findExpenses, mayTake, moneyText, type CostVersion, type ExpenseLine } from "../../src/lib/finance/expense-groups.ts";

const spaces = (text: string) => text.replace(/\s/g, " ");
const line = (id: string, part: Partial<ExpenseLine> = {}): ExpenseLine => ({ id, shipmentId: "s1", shipment: "SH-0101", type: "transport", payee: "Пример-Транс", amount: 450000, currency: "KZT",
  date: "2026-12-10", planned: false, status: "confirmed", createdAt: "2026-12-10T09:00:00Z", cancelledAt: null, reversedAt: null, ...part });
const version = (n: number, status: string, part: Partial<CostVersion> = {}): CostVersion => ({ id: `v${n}`, shipmentId: "s1", shipment: "SH-0101", version: n, status, total: 1250000, currency: "KZT", calculatedAt: "2026-12-15T09:00:00Z", ...part });
const costOf = (lines: ExpenseLine[], versions: CostVersion[]) => expenseGroups(lines, versions)[0].cost;

describe("expenses by shipment", () => {
  it("names one next step of an expense", () => {
    assert.deepEqual(["draft", "confirmed", "allocated", "paid", "cancelled", "reversed"].map(status => expenseStep(line("1", { status }))), ["confirm", "allocate", "pay", null, null, null]);
    assert.equal(expenseStep(line("1", { status: "confirmed", planned: true })), null, "a plan is only compared");
    assert.equal(expenseStep(line("1", { status: "draft", planned: true })), "confirm");
    assert.equal(expenseStep(line("1", { status: "confirmed", shipmentId: null })), null, "nothing to spread it over");
    assert.deepEqual([expenseState(line("1", { planned: true })), expenseState(line("1", { status: "allocated" })), expenseState(line("1", { status: "paid" })), expenseState(line("1", { status: "cancelled", planned: true }))],
      ["План", "Ждёт оплаты", "✓ Оплачен", "Отменён"]);
  });

  it("offers a step only to those whom the database lets take it", () => {
    assert.equal(mayTake("confirm", new Set(["finance.confirm"])), true);
    assert.equal(mayTake("pay", new Set(["finance.manage"])), false);
    assert.equal(mayTake("allocate", new Set(["costing.calculate"])), false, "the landed cost needs purchase prices");
    assert.equal(mayTake("allocate", new Set(["costing.calculate", "prices.purchase.view"])), true);
  });

  it("groups by shipment: sums by currency without the plan and the cancelled, those without a shipment last", () => {
    const groups = expenseGroups([
      line("0", { shipmentId: null, shipment: "—", status: "paid", amount: 10 }), line("1", { status: "cancelled", amount: 99 }), line("2", { amount: 0.1, currency: "EUR", status: "paid" }), line("3", { amount: 0.2, currency: "EUR", status: "allocated" }),
      line("4"), line("5", { planned: true, amount: 7 }), line("6", { shipmentId: "s2", shipment: "SH-0102", status: "paid" }),
    ], null);
    assert.deepEqual(groups.map(group => [group.name, group.count, group.totals.map(spaces), group.left, group.done]), [
      ["SH-0101", 3, ["450 000 ₸", "0,30 €"], 2, false], ["SH-0102", 1, ["450 000 ₸"], 0, true], ["Без поставки", 1, ["10 ₸"], 0, true]]);
    assert.deepEqual(groups[0].lines.map(item => item.id), ["2", "3", "4", "5", "1"], "the cancelled close the group");
    assert.equal(groups[0].cost, null);
  });

  it("tells what the landed cost waits for", () => {
    const paid = line("1", { status: "paid" });
    assert.deepEqual(costOf([paid, line("2"), line("3", { status: "draft" })], [version(1, "approved")]), { kind: "wait", count: 2 });
    assert.deepEqual(costOf([paid, line("2", { planned: true })], []), { kind: "ready" });
    assert.equal(costOf([paid], [version(1, "superseded"), version(2, "draft")])?.kind, "draft");
    assert.equal(costOf([paid], [version(2, "approved"), version(1, "superseded")])?.kind, "approved");
    assert.equal(costOf([paid], [version(1, "superseded")])?.kind, "ready");
    assert.equal(costOf([paid, line("2", { status: "paid", createdAt: "2026-12-16T09:00:00Z" })], [version(1, "approved")])?.kind, "stale", "an expense added later");
    assert.equal(costOf([paid, line("2", { status: "cancelled", cancelledAt: "2026-12-16T09:00:00Z" })], [version(1, "approved")])?.kind, "stale", "an expense cancelled later");
    assert.equal(costOf([paid, line("2", { status: "cancelled", cancelledAt: "2026-12-14T09:00:00Z" })], [version(1, "approved")])?.kind, "approved");
    const [only] = expenseGroups([], [version(1, "draft")]);
    assert.deepEqual([only.name, only.count, only.left, only.done], ["SH-0101", 0, 0, false], "a calculation without expenses is not lost");
    assert.equal(expenseGroups([paid], [])[0].done, false, "paid, but the landed cost is not calculated");
    assert.equal(expenseGroups([line("1", { shipmentId: null, status: "paid" })], [])[0].cost, null);
  });

  it("finds by shipment, payee and amount, and filters by the next step", () => {
    const lines = [line("1"), line("2", { shipment: "SH-0102", payee: null, type: "customs_duty", amount: 1234.5, status: "allocated" }), line("3", { status: "paid" }), line("4", { status: "paid", planned: true })];
    const found = (query: string, filter: Parameters<typeof findExpenses>[1] = null) => findExpenses(lines, filter, query).map(item => item.id);
    assert.deepEqual(found("0102"), ["2"]);
    assert.deepEqual(found("450 000"), ["1", "3", "4"]);
    assert.deepEqual(found("450000 пример"), ["1", "3", "4"]);
    assert.deepEqual(found("1234,50"), ["2"]);
    assert.deepEqual(found("1 234,5"), ["2"]);
    assert.deepEqual(found("пошлина"), ["2"]);
    assert.deepEqual([found("", "allocate"), found("", "pay"), found("", "paid"), found("0102", "paid")], [["1"], ["2"], ["3"], []]);
    assert.deepEqual(lines.map(filterOf), ["allocate", "pay", "paid", null]);
  });

  it("writes money and addresses", () => {
    assert.equal(spaces(moneyText(1234.5, "EUR")), "1 234,50 €");
    assert.equal(financeHref({}), "/finance");
    assert.equal(financeHref({ shipment: "s1", expense: null, panel: "new" }), "/finance?shipment=s1&panel=new");
    assert.equal(financeHref({ cost: "s1", panel: null }), "/finance?cost=s1");
    assert.equal(financeHref({ panel: "rates", currency: "EUR", day: "2026-12-19", back: "e1" }), "/finance?panel=rates&currency=EUR&day=2026-12-19&back=e1");
  });
});
