import { test } from "node:test";
import assert from "node:assert/strict";
import { reconcileSource, type ReconciliationSource, type VisibleDocument } from "../src/lib/google/folder-reconciliation.ts";
const source: ReconciliationSource = { file_id: "Synthetic_file", name: "invoice.pdf", path: "Import/invoice.pdf", present: true, revision: "2", imported_document_id: null, imported_revision: null };
const doc: VisibleDocument = { id: "doc", title: "invoice.pdf", filename: "invoice.pdf", type: "Инвойс", versionId: "v2", version: 2, status: "approved", checksum: "a".repeat(64) };
const reconcile = (s: ReconciliationSource, docs = [doc], ids = new Set<string>()) => reconcileSource(s, docs, ids);
test("name does not establish duplicate; digest must belong to current Drive revision", () => {
  assert.equal(reconcile(source).state, "possible");
  assert.equal(reconcile({ ...source, checked_revision: "1", checked_checksum: doc.checksum }).state, "possible");
  assert.equal(reconcile({ ...source, checked_revision: "2", checked_checksum: doc.checksum }).state, "possible", "stored metadata alone is not verified content");
  assert.equal(reconcile({ ...source, checked_revision: "2", checked_checksum: doc.checksum, verified_version_ids: ["v2"] }).state, "exact");
  assert.equal(reconcile({ ...source, checked_revision: "2", checked_checksum: doc.checksum, verified_version_ids: ["v1"] }).state, "possible");
  assert.equal(reconcile({ ...source, checked_revision: "2", checked_checksum: "b".repeat(64) }).state, "possible");
});
test("identical bytes across subfolders match; translations with different bytes do not", () => {
  for (const path of ["Import/copy.pdf", "Продажа клиенту/copy.pdf"]) {
    assert.equal(reconcile({ ...source, path, name: "copy.pdf", checked_revision: "2", checked_checksum: doc.checksum, verified_version_ids: ["v2"] }).state, "exact");
    assert.equal(reconcile({ ...source, path, name: "translation.pdf", checked_revision: "2", checked_checksum: "b".repeat(64) }).state, "new");
  }
});
test("hidden/unlinked receipts cannot disclose documents, old revision or hashes", () => {
  const privateSource = { ...source, imported_document_id: "hidden", imported_revision: "1", checked_checksum: doc.checksum, checked_revision: "2" };
  const result = reconcile(privateSource, []);
  assert.equal(result.state, "new");
  assert.equal(result.imported_document_id, null);
  assert.equal(result.imported_revision, null);
  assert.equal(JSON.stringify(result).includes("hidden"), false);
  assert.equal(JSON.stringify(result).includes("checksum"), false);
});
test("a file whose document was deleted from Nexus is not offered as a new one", () => {
  const receipt = { ...source, imported_document_id: "gone", imported_revision: "2" };
  const result = reconcileSource(receipt, [], new Set(["gone"]), new Set(["gone"]));
  assert.equal(result.state, "removed", "the link of a deleted document is kept, the document is not in work");
  assert.equal(result.removed_document_id, "gone"); assert.equal(result.imported_document_id, null);
  assert.equal(reconcileSource({ ...receipt, revision: "3" }, [], new Set(), new Set(["gone"])).state, "removed", "a new version on Drive does not bring it back");
  assert.equal(reconcileSource({ ...receipt, present: false }, [], new Set(), new Set(["gone"])).state, "missing");
  // A deleted document the employee may not see is not in the set: nothing about it is told.
  assert.equal(reconcileSource(receipt, [], new Set(), new Set()).removed_document_id, null);
});
test("linked, changed, missing and unsupported are distinct", () => {
  const linked = { ...source, imported_document_id: doc.id, imported_revision: "2" };
  assert.equal(reconcile(linked, [doc], new Set([doc.id])).state, "linked");
  assert.equal(reconcile({ ...linked, revision: "3" }, [doc], new Set([doc.id])).state, "changed");
  assert.equal(reconcile({ ...linked, present: false }, [doc], new Set([doc.id])).state, "missing");
  assert.equal(reconcile({ ...source, name: "archive.zip" }).state, "unsupported");
});
test("files that cannot be uploaded say why before anyone ticks them", () => {
  const mb = 1024 * 1024;
  assert.equal(reconcile({ ...source, name: "scan.pdf", size: 4.4 * mb }, []).state, "new", "4–15 MB from Drive is uploadable");
  assert.equal(reconcile({ ...source, name: "scan.pdf", size: String(15 * mb) }, []).state, "new", "the limit itself is allowed");
  assert.equal(reconcile({ ...source, name: "scan.pdf", size: 15 * mb + 1 }, []).state, "too_large");
  assert.equal(reconcile({ ...source, name: "codes.zip", size: 16 * mb }, []).state, "unsupported", "the format is named first");
  assert.equal(reconcile({ ...source, name: "Вн расчеты KF-11", mime_type: "application/vnd.google-apps.spreadsheet", size: 40 * mb }, []).state, "workbook");
  assert.equal(reconcile({ ...source, name: "Preorder 1st truck", mime_type: "application/vnd.google-apps.spreadsheet", size: mb }, []).state, "new");
  assert.equal(reconcile({ ...source, name: "scan.pdf", size: null }, []).state, "new", "an unknown size is checked on download");
  const linked = reconcile({ ...source, name: "scan.pdf", size: 20 * mb, imported_document_id: "doc", imported_revision: "2" }, [doc], new Set(["doc"]));
  assert.equal(linked.state, "linked", "a file already in Nexus keeps its link");
});
test("a Drive file may be up to 15 MB, a file from a computer up to 4 MB", async () => {
  const { checkDocumentFile, DRIVE_SIZE_LIMIT } = await import("../src/lib/documents/files.ts");
  const file = { name: "scan.pdf", size: 4.4 * 1024 * 1024, type: "" };
  assert.equal(checkDocumentFile(file).ok, false);
  assert.equal(checkDocumentFile(file, DRIVE_SIZE_LIMIT).ok, true);
  assert.equal(checkDocumentFile({ ...file, size: 15 * 1024 * 1024 + 1 }, DRIVE_SIZE_LIMIT).ok, false);
});
