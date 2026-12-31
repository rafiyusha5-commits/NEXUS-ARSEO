import assert from "node:assert/strict";
import { test } from "node:test";
import { legacyDocumentQuery } from "../../src/lib/documents/legacy-anchor.ts";
import { documentDeletedReturn, documentReturn } from "../../src/lib/documents/return-to.ts";

const doc = "00000000-0000-4000-8000-000000000001", shipment = "00000000-0000-4000-8000-000000000002";
test("addresses sent before 22.12.2026 open what they named", () => {
  assert.equal(legacyDocumentQuery("#document-check", {}), "panel=check");
  assert.equal(legacyDocumentQuery("#drive-folder", {}), "panel=drive");
  assert.equal(legacyDocumentQuery("#source-result-r1", { r1: doc }), `doc=${doc}`);
  for (const hash of ["", "#source-documents", "#shipment-document-list", "#source-result-gone", "#invoice-goods"]) assert.equal(legacyDocumentQuery(hash, { r1: doc }), null, hash);
});
test("an action returns to the open document or to its card, never to an address from the form", () => {
  const form = new FormData();
  assert.equal(documentReturn(form, doc), `/documents/${doc}`);
  form.set("return_shipment", shipment);
  assert.equal(documentReturn(form, doc), `/shipments/${shipment}?tab=documents&doc=${doc}`);
  form.set("return_shipment", "//evil.example"); form.set("return_to", "https://evil.example");
  assert.equal(documentReturn(form, doc), `/documents/${doc}`);
});
test("after «Удалить» the list of the shipment opens, not the document that is gone", () => {
  const form = new FormData();
  assert.equal(documentDeletedReturn(form, doc), `/documents/${doc}`);
  form.set("return_shipment", shipment);
  assert.equal(documentDeletedReturn(form, doc), `/shipments/${shipment}?tab=documents&deleted=${doc}`);
  form.set("return_shipment", "https://evil.example");
  assert.equal(documentDeletedReturn(form, doc), `/documents/${doc}`);
});
