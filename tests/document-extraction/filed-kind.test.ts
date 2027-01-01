import test from "node:test";
import assert from "node:assert/strict";
import { filedKind, withFiledKind } from "../../src/lib/document-extraction/filed-kind.ts";
import { reviewDefinitions } from "../../src/lib/document-extraction/review-definitions.ts";
import { QUANTITY_SOURCE_KINDS } from "../../src/lib/shipments/document-quantities.ts";

test("a transport order read as a goods document is an order", () => {
  for (const kind of QUANTITY_SOURCE_KINDS) assert.equal(filedKind(kind, "transport_order"), "transport_order");
  assert.ok(!QUANTITY_SOURCE_KINDS.has(filedKind("invoice", "transport_order")));
});

test("other documents and other readings keep their kind", () => {
  assert.equal(filedKind("invoice", "invoice"), "invoice");
  assert.equal(filedKind("invoice", "other"), "invoice");
  assert.equal(filedKind("invoice", null), "invoice");
  assert.equal(filedKind("waybill", "cmr"), "waybill");
  // The assistant hides the titles of personal documents by this kind.
  assert.equal(filedKind("driver_document", "transport_order"), "driver_document");
  assert.equal(filedKind("transport_order", "transport_order"), "transport_order");
});

test("a stored reading takes the kind from the type of its document, embedded as an object or a list", () => {
  const row = { id: "1", source_kind: "invoice", extracted_data: {}, confirmed_data: { incoterms: "EXW" } };
  for (const document of [{ title: "Заявка", type: { code: "transport_order" } }, [{ title: "Заявка", type: [{ code: "transport_order" }] }]]) {
    const filed = withFiledKind({ ...row, document });
    assert.equal(filed.source_kind, "transport_order");
    assert.deepEqual(filed.confirmed_data, row.confirmed_data);
    const fields = reviewDefinitions(filed).map(field => field.key);
    assert.equal(fields[0], "freight_payee");
    assert.ok(fields.includes("incoterms") && !fields.includes("invoice_number"));
  }
  for (const document of [{ type: { code: "invoice" } }, { type: null }, {}, null, undefined, []]) assert.equal(withFiledKind({ ...row, document }).source_kind, "invoice");
});
