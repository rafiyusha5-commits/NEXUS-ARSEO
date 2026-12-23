import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { expenseGroups, expenseState, expenseStep, financeHref, findExpenses, groupStage, jobKey, jobsOf, mayTake, moneyText, nextJob, parseJob, type CostVersion, type ExpenseLine, type ExpenseRights, type Job } from "../../src/lib/finance/expense-groups.ts";

const spaces = (text: string) => text.replace(/\s/g, " ");
const line = (id: string, part: Partial<ExpenseLine> = {}): ExpenseLine => ({ id, shipmentId: "s1", shipment: "SH-0101", type: "transport", payee: "Пример-Транс", amount: 450000, currency: "KZT", tenge: part.currency && part.currency !== "KZT" ? null : part.amount ?? 450000, document: true,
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

  it("adds up in tenge when every sum has a rate", () => {
    const totals = (...lines: ExpenseLine[]) => expenseGroups(lines, null)[0].totals.map(spaces);
    assert.deepEqual(totals(line("1", { amount: 5200, currency: "EUR", tenge: 2580084 }), line("2", { amount: 0.5 })), ["2 580 084,50 ₸"]);
    assert.deepEqual(totals(line("1", { amount: 5200, currency: "EUR" }), line("2")), ["450 000 ₸", "5 200 €"], "a sum without a rate is not lost");
    assert.deepEqual(totals(line("1", { planned: true })), []);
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

  it("finds by shipment, payee, amount and by what is next", () => {
    const lines = [line("1"), line("2", { shipment: "SH-0102", payee: null, type: "customs_duty", amount: 1234.5, status: "allocated" }), line("3", { status: "paid" }), line("4", { status: "paid", planned: true })];
    const found = (query: string) => findExpenses(lines, query).map(item => item.id);
    assert.deepEqual(found("0102"), ["2"]);
    assert.deepEqual(found("450 000"), ["1", "3", "4"]);
    assert.deepEqual(found("450000 пример"), ["1", "3", "4"]);
    assert.deepEqual(found("1234,50"), ["2"]);
    assert.deepEqual(found("1 234,5"), ["2"]);
    assert.deepEqual(found("пошлина"), ["2"]);
    assert.deepEqual([found("распределить"), found("оплату"), found("оплачен"), found("план")], [["1"], ["2"], ["3"], ["4"]]);
    assert.deepEqual(findExpenses([line("1", { amount: 5200, currency: "EUR", tenge: 2580084 })], "2 580 084").length, 1, "by the sum in tenge");
  });

  const all: ExpenseRights = { confirm: true, allocate: true, pay: true, calculate: true, approve: true }, none: ExpenseRights = { confirm: false, allocate: false, pay: false, calculate: false, approve: false };
  const two = { shipmentId: "s2", shipment: "SH-0102" };
  const keys = (jobs: readonly Job[]) => jobs.map(jobKey);

  it("lays out what the viewer has to do in the order of the work", () => {
    const jobs = (lines: ExpenseLine[], versions: CostVersion[] | null, rights = all) => keys(jobsOf(expenseGroups(lines, versions)[0], rights));
    const lines = [line("pay", { status: "allocated" }), line("spread"), line("draft", { status: "draft" }), line("paid", { status: "paid" }), line("plan", { planned: true })];
    assert.deepEqual(jobs(lines, []), ["expense:spread", "expense:draft", "expense:pay"], "the landed cost waits for the expenses");
    assert.deepEqual(jobs([lines[0], lines[3]], []), ["cost:s1", "expense:pay"]);
    assert.deepEqual(jobs([lines[0]], [version(1, "draft")]), ["cost:s1", "expense:pay"]);
    assert.deepEqual(jobs([lines[0]], [version(1, "draft")], { ...all, approve: false }), ["expense:pay"], "the approval is not theirs");
    assert.deepEqual(jobs([lines[3]], [version(1, "approved")]), []);
    assert.deepEqual(jobs(lines, null, { ...none, pay: true }), ["expense:pay"]);
    assert.deepEqual(jobs(lines, null, none), []);
  });

  it("opens the next thing after one is done", () => {
    const next = (job: string, lines: ExpenseLine[], versions: CostVersion[] | null = [], rights = all) => jobKey(nextJob(expenseGroups(lines, versions), rights, parseJobOf(job)));
    const parseJobOf = (key: string): Job => { const [kind, id] = key.split(":"); return { kind: kind as Job["kind"], id }; };
    const lines = [line("a"), line("b"), line("c", { ...two, status: "allocated" })];
    assert.equal(next("expense:a", lines), "expense:b");
    assert.equal(next("expense:b", lines), "cost:s2", "passed over «a»: the run goes on, to the landed cost of the next shipment first");
    assert.equal(next("expense:b", lines.slice(1)), "cost:s1", "the last expense the landed cost waited for");
    assert.equal(next("expense:b", lines.slice(1), null), "expense:c", "the viewer does not work with the landed cost");
    assert.equal(next("expense:a", [line("a", { status: "draft" }), line("b")]), "expense:a", "confirmed — now it is spread in the same card");
    assert.equal(next("expense:a", [line("a", { status: "draft", planned: true }), line("b")]), "expense:b", "a plan is not spread");
    assert.equal(next("expense:a", [line("a", { status: "draft" }), line("b", { status: "draft" })], null, { ...none, confirm: true }), "expense:b");
    assert.equal(next("cost:s1", [line("a", { status: "allocated" })]), "cost:s1", "calculated — now it is checked in the same card");
    assert.equal(next("cost:s1", [line("a", { status: "allocated" })], [version(1, "draft")]), "expense:a");
    assert.equal(next("expense:a", [line("a", { status: "allocated" })], [version(1, "approved")]), "list");
    assert.equal(next("expense:a", [line("a", { status: "paid" })], [version(1, "approved")]), "", "nothing to do in it: the card stays");
  });

  it("tells how far a shipment is", () => {
    const stage = (lines: ExpenseLine[], versions: CostVersion[] | null) => { const { stage: at, text, done } = groupStage(expenseGroups(lines, versions)[0]); return [at, text, done]; };
    const paid = line("1", { status: "paid" }), unpaid = line("2", { status: "allocated" });
    assert.deepEqual(stage([line("1"), line("2")], []), [1, "распределить 2 расхода", false]);
    assert.deepEqual(stage([unpaid], []), [2, "посчитать себестоимость", false]);
    assert.deepEqual(stage([paid, line("2", { status: "paid", createdAt: "2026-12-16T09:00:00Z" })], [version(1, "approved")]), [2, "пересчитать себестоимость", false]);
    assert.deepEqual(stage([paid], [version(1, "draft")]), [3, "утвердить себестоимость", false]);
    assert.deepEqual(stage([paid, unpaid], [version(1, "approved")]), [4, "осталось оплатить: 1", false]);
    assert.deepEqual(stage([paid], [version(1, "approved")]), [4, "✓ готово", true]);
    assert.deepEqual([stage([line("1"), unpaid], null), stage([paid], null)], [[null, "осталось 2 дела", false], [null, "✓ готово", true]]);
  });

  it("takes only known things from a form", () => {
    const id = "ac500000-0000-4000-8000-000000000001";
    assert.deepEqual([parseJob(`expense:${id}`), parseJob(`cost:${id}`), parseJob("list")], [{ kind: "expense", id }, { kind: "cost", id }, "list"]);
    for (const value of ["", "expense:1", `panel:${id}`, `expense:${id}&panel=new`, "https://example.com"]) assert.equal(parseJob(value), null, value);
    assert.equal(jobKey(null), "");
  });

  it("writes money and addresses", () => {
    assert.equal(spaces(moneyText(1234.5, "EUR")), "1 234,50 €");
    assert.equal(financeHref({}), "/finance");
    assert.equal(financeHref({ shipment: "s1", expense: null, panel: "new" }), "/finance?shipment=s1&panel=new");
    assert.equal(financeHref({ cost: "s1", panel: null }), "/finance?cost=s1");
    assert.equal(financeHref({ panel: "rates", currency: "EUR", day: "2026-12-19", back: "e1" }), "/finance?panel=rates&currency=EUR&day=2026-12-19&back=e1");
  });
});
