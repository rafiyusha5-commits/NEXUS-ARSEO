import assert from "node:assert/strict";
import test from "node:test";
import { findPlans, inPacks, ownComment, packsText, planFilters, planGroups, planHref, planId, planLineFacts, planStages, planState, planStep, type Plan, type PlanLine } from "../../src/lib/replenishment/purchase-plans.ts";

const plan = (id: string, status: string, part: Partial<Plan> = {}): Plan => ({ id, name: `План ${id}`, version: 1, status, fromOrder: true, forecast: null, supplierId: "s1", supplier: "Example Oy",
  start: "2026-12-11", end: "2027-02-28", createdAt: "2026-12-11T08:00:00Z", reviewedAt: null, approvedAt: null, comment: null, createdBy: "u", ...part });
const line = (part: Partial<PlanLine> = {}): PlanLine => ({ id: "l", productId: "p", sku: "1001", name: "Печенье", demand: 6900, stock: 1200, transit: 2000, reserved: 300, safety: 500, expiring: 40,
  suggested: 3740, rounded: 3780, unit: "box", pack: 60, ordered: 3900, orderDate: null, shipmentId: null, comment: null, ...part });

test("the next step follows the status and the logistics check", () => {
  assert.equal(planStep(plan("1", "draft")), "submit");
  assert.equal(planStep(plan("1", "in_review")), "review");
  assert.equal(planStep(plan("1", "in_review", { reviewedAt: "2026-12-12T08:00:00Z" })), "approve");
  assert.equal(planStep(plan("1", "approved")), "order");
  for (const status of ["ordered", "superseded", "archived"]) assert.equal(planStep(plan("1", status)), null);
  assert.equal(planState(plan("1", "in_review", { reviewedAt: "2026-12-12T08:00:00Z" })), "Ждёт утверждения директора");
  assert.equal(planState(plan("1", "ordered")), "✓ Поставка создана");
});

test("plans are grouped by supplier, those with work first, past plans apart", () => {
  const groups = planGroups([plan("1", "ordered", { supplierId: "s2", supplier: "Sample AB" }), plan("2", "draft"), plan("3", "archived"), plan("4", "approved")]);
  assert.deepEqual(groups.map(group => [group.name, group.current.map(item => item.id), group.past.map(item => item.id)]), [["Example Oy", ["2", "4"], ["3"]], ["Sample AB", [], ["1"]]]);
});

test("the search reads the plan, the supplier and its goods; a filter keeps one step", () => {
  const plans = [plan("1", "draft"), plan("2", "approved", { supplier: "Sample AB", supplierId: "s2" })], goods = { 1: { products: 1, pieces: 60, text: "1001 Печенье овсяное" }, 2: { products: 1, pieces: 60, text: "2002 Вафли" } };
  const ids = (step: Parameters<typeof findPlans>[2], query: string) => findPlans(plans, goods, step, query).map(item => item.id);
  assert.deepEqual(ids(null, "вафли sample"), ["2"]); assert.deepEqual(ids(null, "1001"), ["1"]); assert.deepEqual(ids("order", ""), ["2"]); assert.deepEqual(ids("order", "печенье"), []);
  assert.deepEqual(planFilters(plans).map(item => [item.step, item.count]), [["submit", 1], ["order", 1]]);
});

test("the way of a plan shows the days passed and where it stands", () => {
  const stages = planStages(plan("1", "in_review", { reviewedAt: "2026-12-12T08:00:00Z" }))!;
  assert.deepEqual(stages.map(stage => stage.at), ["done", "done", "now", "next"]);
  assert.deepEqual(stages.map(stage => stage.day), ["2026-12-11T08:00:00Z", "2026-12-12T08:00:00Z", null, null]);
  assert.deepEqual(planStages(plan("1", "ordered"))!.map(stage => stage.at), ["done", "done", "done", "done"]);
  assert.equal(planStages(plan("1", "superseded")), null);
});

test("a line compares what there is, what is needed and what is ordered", () => {
  assert.deepEqual(planLineFacts(line(), true), { have: 3160, need: 6900, uncounted: false, unknownStock: false, short: 3740, difference: 120 });
  // The safety stock of a forecast is on top of its sales; the shortage is not guessed there.
  assert.deepEqual(planLineFacts(line(), false), { have: 3160, need: 7400, uncounted: false, unknownStock: false, short: null, difference: 120 });
  const byHand = planLineFacts(line({ demand: 0, safety: 0, stock: 0, transit: 0, expiring: 0, reserved: 0, rounded: 3900 }), true);
  assert.deepEqual([byHand.uncounted, byHand.unknownStock, byHand.short, byHand.difference], [true, true, null, 0]);
});

test("quantities are read in packs", () => {
  assert.equal(packsText(line())!.replaceAll("\u00a0", " "), "65 коробов по 60 шт.");
  assert.equal(packsText(line({ unit: "pallet", pack: 3900 }))!.replace(/\s/g, " "), "1 паллета по 3 900 шт.");
  assert.equal(packsText(line({ unit: "piece", pack: 1 })), null);
  assert.equal(inPacks(120, line()), "2 короба"); assert.equal(inPacks(5, line({ unit: "piece", pack: 1 })), "5\u00a0шт.");
});

test("the note of the order about its own difference is not a comment", () => {
  assert.equal(ownComment("Рекомендовано 63, заказано 65 (коробов)"), null); assert.equal(ownComment("Рекомендовано 0.5, заказано 1 (паллет)"), null);
  assert.equal(ownComment("Рекомендовано 63, заказано 65 (коробов), к акции"), "Рекомендовано 63, заказано 65 (коробов), к акции"); assert.equal(ownComment("К акции"), "К акции"); assert.equal(ownComment(null), null);
});

test("the address keeps only what is open", () => {
  assert.equal(planHref(), "/purchase-plans"); assert.equal(planHref({ plan: "x", panel: null }), "/purchase-plans?plan=x"); assert.equal(planHref({ panel: "new" }), "/purchase-plans?panel=new");
  assert.equal(planId("A0000000-0000-4000-8000-000000000001"), "a0000000-0000-4000-8000-000000000001"); assert.equal(planId("1 or 1=1"), null); assert.equal(planId(undefined), null);
});
