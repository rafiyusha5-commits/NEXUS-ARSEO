import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { expenseDocumentLabel, expenseProposals, type ExpenseDocument } from "../../src/lib/finance/expense-documents.ts";

const doc = (id: string, typeCode: string, extra: Partial<ExpenseDocument> = {}): ExpenseDocument => ({
  id, typeCode, typeName: typeCode, number: null, title: `Синт ${id}`, date: "2026-12-05", amount: null, currencyId: null, counterpartyId: null, status: "uploaded", ...extra,
});

describe("expenses proposed from the documents of a shipment", () => {
  it("proposes expense documents only, with the card's amount", () => {
    const proposals = expenseProposals([doc("a", "transport_order", { amount: 2500, currencyId: "eur" }), doc("b", "cmr"), doc("c", "invoice")], [], []);
    assert.deepEqual(proposals.map(p => [p.key, p.amount]), [["a|transport", 2500]]);
  });

  it("proposes a duty and a VAT for a declaration, without the card's total", () => {
    const proposals = expenseProposals([doc("d", "customs_declaration", { amount: 900 })], [], []);
    assert.deepEqual(proposals.map(p => [p.expenseType, p.amount]), [["customs_duty", null], ["tax", null]]);
  });

  it("stops proposing once an expense is made or the document is marked «Не расход»; a cancelled one proposes again", () => {
    const docs = [doc("a", "transport_order"), doc("d", "customs_declaration"), doc("r", "act", { status: "rejected" })];
    const proposals = expenseProposals(docs, [{ documentId: "a", expenseType: "transport", status: "confirmed" },
      { documentId: "d", expenseType: "tax", status: "cancelled" }], [{ documentId: "d", expenseType: "customs_duty" }]);
    assert.deepEqual(proposals.map(p => p.key), ["d|tax"]);
  });

  it("does not propose a bill again once its expense is made with another type", () => {
    const docs = [doc("b", "payment_invoice"), doc("c", "payment_invoice"), doc("d", "customs_declaration")];
    const made = (status: string) => expenseProposals(docs, [{ documentId: "b", expenseType: "transport", status }, { documentId: "d", expenseType: "customs_duty", status }], []).map(p => p.key);
    assert.deepEqual(made("confirmed"), ["c|other", "d|tax"]);
    assert.deepEqual(made("cancelled"), ["b|other", "c|other", "d|customs_duty", "d|tax"]);
  });

  it("names a document by type, number and date", () => {
    assert.equal(expenseDocumentLabel({ typeName: "Договор-заявка", number: "140", title: "x", date: "2026-12-05" }), "Договор-заявка № 140 от 05.12.2026");
    assert.equal(expenseDocumentLabel({ typeName: "Акт", number: null, title: "Акт услуг", date: null }), "Акт · Акт услуг");
  });
});
