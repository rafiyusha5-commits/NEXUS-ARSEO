import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { agreedDecisions, chosenDecision, confirmationPlan, isTransportDocument, keepEachDecision, manualDecision, ownDecisions, isInternalTable, isOutsideReconciliation, reconcileRows, reconcileSummary, type ReconcileDecision, type ReconcileSource } from "../../src/lib/documents/reconcile.ts";

// Synthetic documents of one shipment.
const source = (id: string, kind: string, extracted: Record<string, unknown>, extra: Partial<ReconcileSource> = {}): ReconcileSource =>
  ({ id, title: kind, kind, transportId: null, status: "extracted", extracted, confirmed: {}, ...extra });
const invoice = source("inv", "Инвойс", { invoice_number: "INV-1", gross_weight_kg: 20450, net_weight_kg: 19800, incoterms: "FCA Город" });
const packing = source("pack", "Упак. лист", { invoice_number: "INV-1", gross_weight_kg: "20 450,0", net_weight_kg: 19800 });
const cmr = source("cmr", "CMR", { gross_weight_kg: "20450", net_weight_kg: "18900", seals: "S-100" });
const row = (rows: ReturnType<typeof reconcileRows>, field: string) => rows.find(item => item.field === field)!;

describe("shipment reconciliation", () => {
  it("compares the documents with each other: agreed, disagreed, found once", () => {
    const rows = reconcileRows([invoice, packing, cmr], [], 1);
    assert.equal(row(rows, "invoice_number").state, "agreed");
    assert.equal(row(rows, "gross_weight_kg").state, "agreed", "numbers are compared by value");
    const net = row(rows, "net_weight_kg");
    assert.equal(net.state, "conflict");
    assert.equal(net.suggestion, "19800", "the value most documents give is suggested");
    assert.deepEqual(net.options.map(option => option.sources), [["Инвойс", "Упак. лист"], ["CMR"]]);
    assert.equal(row(rows, "seals").state, "single");
    assert.equal(row(rows, "incoterms").state, "single");
    assert.deepEqual(reconcileSummary(rows), { conflicts: 1, singles: 2, accepted: 0, agreed: 2, open: 3 });
  });

  it("does not take two documents of one kind for an agreement", () => {
    const copy = source("inv2", "Инвойс", { ...invoice.extracted });
    const rows = reconcileRows([invoice, copy], [], 1);
    assert.ok(rows.every(item => item.state === "single"), "a copy of the invoice does not confirm the invoice");
    assert.deepEqual(agreedDecisions(rows), []);
  });

  it("does not suggest anything on a tie", () => {
    const rows = reconcileRows([invoice, cmr], [], 1);
    assert.equal(row(rows, "net_weight_kg").suggestion, null);
  });

  it("compares vehicle data per vehicle only when the shipment has several", () => {
    const one = source("a", "CMR", { vehicle_plate: "A 123 BC" }, { transportId: "t1" });
    const other = source("b", "Заявка", { vehicle_plate: "a123bc" });
    assert.equal(row(reconcileRows([one, other], [], 1), "vehicle_plate").state, "agreed", "one vehicle: an unassigned document is the same truck");
    const split = reconcileRows([one, other], [], 2).filter(item => item.field === "vehicle_plate");
    assert.deepEqual(split.map(item => [item.transportId, item.state]), [[null, "single"], ["t1", "single"]]);
  });

  it("accepts agreed values itself and keeps what every document said", () => {
    const decisions = agreedDecisions(reconcileRows([invoice, packing, cmr], [], 1));
    assert.deepEqual(decisions.map(decision => decision.field), ["invoice_number", "gross_weight_kg"]);
    assert.ok(decisions.every(decision => decision.auto));
    assert.deepEqual(decisions[1].basis, { inv: "20450", pack: "20 450,0", cmr: "20450" });
  });

  it("«Всё верно» in a document accepts only what no other document says", () => {
    const rows = reconcileRows([invoice, packing, cmr], [], 1);
    assert.deepEqual(ownDecisions(rows, "cmr").map(decision => [decision.field, decision.value, decision.auto]), [["seals", "S-100", false]], "a disagreement stays with «Сверка поставки»");
    assert.deepEqual(ownDecisions(rows, "inv").map(decision => decision.field), ["incoterms"]);
    assert.deepEqual(ownDecisions(rows, "pack"), []);
    assert.deepEqual(ownDecisions(reconcileRows([invoice, source("inv2", "Инвойс", { ...invoice.extracted })], [], 1), "inv"), [], "a copy has the values too");
  });

  it("lets the employee choose only a value one of the documents gives", () => {
    const net = row(reconcileRows([invoice, packing, cmr], [], 1), "net_weight_kg");
    assert.equal(chosenDecision(net, "18 900")?.value, "18900");
    assert.equal(chosenDecision(net, "17000"), null);
  });

  it("takes a typed value when every document was misread", () => {
    const net = row(reconcileRows([invoice, packing, cmr], [], 1), "net_weight_kg");
    assert.equal(manualDecision(net, "19 750,5")?.value, "19750.5");
    assert.equal(manualDecision(net, "около тонны"), null, "a weight must be a number");
    assert.equal(manualDecision(net, " "), null);
    const dated = row(reconcileRows([source("a", "Инвойс", { invoice_date: "2026-01-02" }), source("b", "CMR", { invoice_date: "2026-01-03" })], [], 1), "invoice_date");
    assert.equal(manualDecision(dated, "5.1.2026")?.value, "2026-01-05");
    assert.equal(manualDecision(dated, "31.02.2026"), null);
    const decision = manualDecision(net, "19750")!;
    assert.equal(row(reconcileRows([invoice, packing, cmr], [decision], 1), "net_weight_kg").state, "accepted", "the typed value covers what the documents said");
  });

  it("leaves out a heading read as the carrier and does not confirm it", () => {
    const order = source("o1", "Договор-заявка", { carrier_name: "2 3 Заказчик", vehicle_plate: "A123BC" });
    const signed = source("o2", "Договор-заявка · подписанная", { carrier_name: ",,Заказчик" });
    const rows = reconcileRows([order, signed], [], 1);
    assert.ok(!rows.some(item => item.field === "carrier_name"));
    const plate: ReconcileDecision = { transportId: null, field: "vehicle_plate", value: "A123BC", basis: { o1: "A123BC" }, auto: false };
    const [step] = confirmationPlan([order], reconcileRows([order], [plate], 1), { canApply: true, vehicleCount: 1 });
    assert.deepEqual(step.data, { vehicle_plate: "A123BC" });
  });

  it("compares the carrier's contract apart from the supply contract", () => {
    const supply = source("c1", "Контракт с поставщиком", { contract_number: "1/11" });
    const packingRef = source("p1", "Упак. лист", { contract_number: "1/11" });
    const freight = source("f1", "Прочий документ", { contract_number: "118" }, { fileTitle: "Счёт на предоплату 30% за перевозку.pdf" });
    const order = source("o1", "Договор-заявка на перевозку", { contract_number: "118" }, { kind: "transport_order" });
    assert.ok(isTransportDocument(freight) && isTransportDocument(order) && !isTransportDocument(supply));
    const rows = reconcileRows([supply, packingRef, freight, order], [], 1);
    assert.deepEqual(rows.map(item => [item.field, item.label, item.state]), [
      ["contract_number", "Номер договора поставки", "agreed"], ["transport_contract_number", "Номер договора перевозки", "agreed"]]);
    const decisions = agreedDecisions(rows);
    const plan = confirmationPlan([supply, packingRef, freight, order], reconcileRows([supply, packingRef, freight, order], decisions, 1), { canApply: false, vehicleCount: 1 });
    assert.equal(plan.find(step => step.extractionId === "f1")?.data.contract_number, "118", "the carrier's document keeps its contract");
  });

  it("leaves every document its own value when different values are right", () => {
    const a = source("a", "Инвойс", { contract_number: "1/11" }), b = source("b", "Сертификат", { contract_number: "7/22" });
    const row0 = row(reconcileRows([a, b], [], 1), "contract_number");
    assert.ok(row0.keepDefault, "contracts offer «у каждого своё» first");
    const keep = keepEachDecision(row0);
    const rows = reconcileRows([a, b], [keep], 1);
    assert.equal(row(rows, "contract_number").state, "accepted");
    assert.deepEqual(confirmationPlan([a, b], rows, { canApply: true, vehicleCount: 1 }).map(step => step.data.contract_number), ["1/11", "7/22"]);
    assert.ok(!row(reconcileRows([invoice, packing, cmr], [], 1), "net_weight_kg").keepDefault, "a weight has one right value");
  });

  it("keeps a decision until a document says something it did not cover", () => {
    const decision: ReconcileDecision = { transportId: null, field: "net_weight_kg", value: "19800", basis: { inv: "19800", pack: "19800", cmr: "18900" }, auto: false };
    assert.equal(row(reconcileRows([invoice, packing, cmr], [decision], 1), "net_weight_kg").state, "accepted");
    const reread = { ...cmr, extracted: { ...cmr.extracted, net_weight_kg: "18000" } };
    const reopened = row(reconcileRows([invoice, packing, reread], [decision], 1), "net_weight_kg");
    assert.equal(reopened.state, "conflict");
    assert.ok(reopened.reopened);
    const added = source("new", "ДТ", { net_weight_kg: "17500" });
    assert.ok(row(reconcileRows([invoice, packing, cmr, added], [decision], 1), "net_weight_kg").reopened, "a new document reopens the question");
  });

  it("confirms a document once all its fields are accepted, with the accepted values", () => {
    const sources = [invoice, packing, cmr];
    const accepted = (field: string, value: string): ReconcileDecision => ({ transportId: null, field, value, basis: {}, auto: true });
    const decisions = [accepted("invoice_number", "INV-1"), accepted("gross_weight_kg", "20450"), { ...accepted("net_weight_kg", "19800"), basis: { cmr: "18900" } }];
    let plan = confirmationPlan(sources, reconcileRows(sources, decisions, 1), { canApply: true, vehicleCount: 1 });
    assert.deepEqual(plan.map(step => step.extractionId), ["pack"], "the invoice still has its incoterms, the CMR its seals");
    assert.deepEqual(plan[0].data, { invoice_number: "INV-1", gross_weight_kg: 20450, net_weight_kg: 19800 });
    decisions.push(accepted("seals", "S-100"), accepted("incoterms", "FCA Город"));
    plan = confirmationPlan(sources, reconcileRows(sources, decisions, 1), { canApply: true, vehicleCount: 1 });
    const cmrStep = plan.find(step => step.extractionId === "cmr")!;
    assert.equal(cmrStep.data.net_weight_kg, 19800, "the CMR is confirmed with the value chosen for the shipment");
    assert.ok(plan.every(step => step.apply));
    // Already confirmed with the same data: nothing to do. An unassigned document of a shipment with two vehicles is not written to the card.
    const done = sources.map(item => ({ ...item, status: "confirmed", confirmed: plan.find(step => step.extractionId === item.id)!.data }));
    assert.deepEqual(confirmationPlan(done, reconcileRows(done, decisions, 1), { canApply: true, vehicleCount: 1 }), []);
    const two = confirmationPlan(sources, reconcileRows(sources, decisions, 2), { canApply: true, vehicleCount: 2 });
    assert.ok(two.length && two.every(step => !step.apply));
    assert.ok(confirmationPlan(sources, reconcileRows(sources, decisions, 1), { canApply: false, vehicleCount: 1 }).every(step => !step.apply));
  });

  it("never confirms a customs document or one confirmed with more than requisites", () => {
    const customs = source("dt", "ДТ", { invoice_number: "INV-1", customs_record: { kind: "declaration", fields: [] } });
    const reviewed = source("pl2", "Упак. лист", { invoice_number: "INV-1" }, { status: "confirmed", confirmed: { invoice_number: "INV-1", customs_review_note: "проверено" } });
    const decisions: ReconcileDecision[] = [{ transportId: null, field: "invoice_number", value: "INV-2", basis: { dt: "INV-1", pl2: "INV-1" }, auto: false }];
    assert.deepEqual(confirmationPlan([customs, reviewed], reconcileRows([customs, reviewed], decisions, 1), { canApply: true, vehicleCount: 1 }), []);
  });

  it("offers a number in one form", () => {
    const gross = row(reconcileRows([packing, cmr], [], 1), "gross_weight_kg");
    assert.equal(gross.options[0].value, "20450");
  });

  it("shows the original reading of a document confirmed with another value", () => {
    const confirmed = { ...cmr, status: "confirmed", confirmed: { ...cmr.extracted, net_weight_kg: 19800 } };
    const net = row(reconcileRows([invoice, confirmed], [], 1), "net_weight_kg");
    assert.equal(net.state, "agreed");
    assert.equal(net.cells.find(cell => cell.sourceId === "cmr")?.read, "18900");
  });

  it("treats unread spreadsheets of unknown type as internal tables", () => {
    assert.ok(isInternalTable({ status: "failed", kind: "other", mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }));
    assert.ok(!isInternalTable({ status: "failed", kind: "invoice", mimeType: "application/vnd.ms-excel" }));
    assert.ok(!isInternalTable({ status: "failed", kind: "other", mimeType: "application/pdf" }));
    assert.ok(!isInternalTable({ status: "extracted", kind: "other", mimeType: "text/csv" }));
  });

  it("keeps sticker layouts and label photos out of the comparison", () => {
    assert.ok(isOutsideReconciliation("sticker_layout"));
    assert.ok(isOutsideReconciliation("conformity_declaration"));
    for (const code of ["invoice", "cmr", "packing_list", "other", "marking_codes_file", "certificate", "", null, undefined]) assert.ok(!isOutsideReconciliation(code), String(code));
  });
});
