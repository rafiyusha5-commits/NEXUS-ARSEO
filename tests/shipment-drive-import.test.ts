import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createHash, randomUUID } from "node:crypto";
import { runInNewContext } from "node:vm";
import ts from "typescript";
import * as files from "../src/lib/documents/files.ts";
import { insideFolder } from "../src/lib/google/shipment-folder.ts";
import { isUuid } from "../src/lib/documents/rules.ts";
import * as processingStatus from "../src/lib/documents/processing-status.ts";
import * as publicMessage from "../src/lib/errors/public-message.ts";
import * as workflow from "../src/lib/agent/shipment-workflow.ts";
import { isShipmentDriveRoot } from "../src/lib/google/shipment-drive.ts";
import { tooLarge } from "../src/lib/google/folder-reconciliation.ts";
import { DRIVE_ID } from "../src/lib/google/drive-readonly.ts";
import { DRIVE_BATCH_LIMIT } from "../src/lib/google/document-classify.ts";

// Execute the real action with I/O replaced; file validation and Storage path rules stay real.
const action = ts.transpileModule(readFileSync(new URL("../src/app/shipments/drive-folder-actions.ts", import.meta.url), "utf8"), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
const cases = [
  ...["Invoice.pdf", "Despatch note.pdf", "ДТ Поставка 19.03.2026.pdf", "Заявка на перевозку.docx", "a".repeat(150) + ".pdf"].map(filename => ({ filename, fault: "" })),
  ...["timeout", "stream", "storage", "lost-response", "lost-response-moved", "revoked", "forged", "after-download", "after-storage", "changed-during-download", "deleted-receipt", "deleted-copy"].map(fault => ({ filename: "Synthetic.pdf", fault })),
];
for (const { filename, fault } of cases) {
  test(`Drive action ${fault || "success"}: ${filename.slice(0, 50)}`, async () => {
    const shipment = randomUUID(), existing = randomUUID(), type = randomUUID();
    const bytes = new TextEncoder().encode(filename.endsWith("docx") ? "PK\x03\x04test" : "%PDF-1.4\ntest");
    const source: { file_id: string; revision: string; present: boolean; imported_document_id: string | null; imported_revision: string | null } = { file_id: "Drive_file_123456", revision: "7", present: true, imported_document_id: null, imported_revision: null };
    if (fault === "deleted-receipt") { source.imported_document_id = existing; source.imported_revision = source.revision; }
    const folder = "Drive_folder_123456";
    const uploaded: string[] = [], removed: string[] = [];
    let registrations = 0;
    let moved = false;
    let referenceCalls = 0, injectFault = true;
    const query = (data: unknown) => ({ select() { return this; }, eq() { return this; }, is() { return this; }, neq() { return this; }, single: async () => ({ data }), maybeSingle: async () => ({ data }), limit: async () => ({ data: [data] }) });
    const storage = {
      download: async () => ({ data: new Blob([fault === "forged" ? new Uint8Array(bytes.length) : bytes]) }),
      upload: async (path: string, actual: Uint8Array) => { assert.ok(files.isDocumentStoragePath(path)); assert.deepEqual(actual, bytes); uploaded.push(path); return { error: fault === "storage" ? { message: "SYNTH_SECRET provider detail" } : null }; },
      remove: async (paths: string[]) => { removed.push(...paths); return { error: null }; },
    };
    // A document deleted from Nexus: read by its id it says so, among the documents in work it is not found.
    const deleted = () => { let working = false; const q = { select: () => q, eq: () => q, neq: () => q, is: () => { working = true; return q; }, maybeSingle: async () => ({ data: working ? null : { id: existing, archived_at: "2026-12-30T10:00:00Z" } }) }; return q; };
    const supabase = { from: (table: string) => table === "documents" && fault.startsWith("deleted") ? deleted() : query(table === "document_versions" ? {
      id: randomUUID(), document_id: existing, version_number: 1, storage_bucket: files.DOCUMENT_BUCKET,
      storage_path: "synthetic/existing.pdf", file_size_bytes: bytes.length,
    } : { id: shipment, current_version: 1 }), storage: { from: () => storage } };
    const db = {
      from: (table: string) => query(table === "shipment_drive_folders" ? { folder_id: folder } : source),
      rpc: async (name: string, params: Record<string, unknown>) => {
        if (name === "begin_shipment_drive_operation") return { data: { action: "run", attempt: 1 }, error: null };
        if (name === "record_shipment_drive_operation") return { data: null, error: null };
        assert.equal(name, "import_shipment_drive_file"); registrations++;
        assert.equal(params.p_filename, filename, "original name is preserved for display");
        assert.equal(params.p_checksum, createHash("sha256").update(bytes).digest("hex"));
        assert.equal(params.p_storage_path, uploaded.at(-1));
        assert.equal(params.p_type_id, type);
        if (fault === "revoked") return { data: null, error: { code: "42501", message: "SYNTH_SECRET denied" } };
        if (fault.startsWith("lost-response")) { source.imported_document_id = existing; source.imported_revision = source.revision; return { data: null, error: { message: "SYNTH_SECRET response lost" } }; }
        return { data: existing, error: null };
      },
    };
    const dependencies: Record<string, unknown> = {
      "@/lib/agent/shipment-workflow": workflow,
      "node:crypto": { createHash, randomUUID }, "next/cache": { revalidatePath() {} },
      "next/navigation": { redirect: (url: string) => { throw new Error(url); } },
      "@/lib/auth/access": { requireUser: async () => ({ supabase }) },
      "@/lib/permissions": { loadPermissions: async (_: unknown, names: string[]) => Object.fromEntries(names.map(n => [n, true])) },
      "@/lib/documents/rules": { isUuid }, "@/lib/documents/files": files,
      "@/lib/documents/processing-status": processingStatus,
      "@/lib/google/shipment-gateway": { shipmentDriveGateway: async () => db },
      "@/lib/google/shipment-folder": { insideFolder },
      "@/lib/google/shipment-drive": { isShipmentDriveRoot }, "@/lib/google/folder-reconciliation": { tooLarge },
      "@/lib/google/drive-readonly": { DRIVE_ID }, "@/lib/google/document-classify": { DRIVE_BATCH_LIMIT }, "@/lib/errors/public-message": publicMessage, "@/lib/documents/page-reading": { detectFileKind: async () => ({ suggestion: null, reading: { pageCount: 1, pages: [], by: "none" } }) },
      "@/lib/google/drive-server": { shipmentDrive: () => ({
        scopedReference: async () => {
          referenceCalls++;
          if (injectFault && ((fault === "after-download" && referenceCalls === 2) || (fault === "after-storage" && referenceCalls === 3)))
            throw new Error("SYNTH_SECRET interrupted");
          return { ancestors: moved ? [] : [folder], version: injectFault && fault === "changed-during-download" && referenceCalls >= 2 ? "8" : source.revision };
        },
        download: async () => {
          if (fault === "timeout") throw new Error("SYNTH_SECRET timeout before download");
          return { blob: fault === "stream" ? { size: bytes.length, arrayBuffer: async () => { throw new Error("SYNTH_SECRET broken stream"); } } : new Blob([bytes]), filename };
        },
      }) },
    };
    const exports: { importShipmentDriveFile?: (form: FormData) => Promise<void> } = {};
    runInNewContext(action, { exports, require: (name: string) => { assert.ok(name in dependencies, name); return dependencies[name]; }, AbortSignal, Uint8Array, Error });
    const form = new FormData();
    for (const [key, value] of Object.entries({ shipment_id: shipment, document_type_id: type, file_id: source.file_id, revision: source.revision, confirm: "yes" })) form.set(key, value);
    await assert.rejects(exports.importShipmentDriveFile!(form), error => {
      assert.ok(error instanceof Error);
      assert.equal(error.message.includes("SYNTH_SECRET"), false);
      assert.equal(error.message.includes("success="), !fault);
      assert.equal(decodeURIComponent(error.message).includes("удалён из Nexus"), fault.startsWith("deleted"), "only a deleted document is called deleted");
      return true;
    });
    assert.equal(registrations, ["timeout", "stream", "storage", "forged", "after-download", "after-storage", "changed-during-download", "deleted-receipt", "deleted-copy"].includes(fault) ? 0 : 1);
    assert.equal(uploaded.length, ["timeout", "stream", "forged", "after-download", "changed-during-download", "deleted-receipt", "deleted-copy"].includes(fault) ? 0 : 1);
    assert.deepEqual(removed, fault ? [] : uploaded, "never delete a possibly registered staging file");
    if (["after-download", "after-storage", "changed-during-download"].includes(fault)) {
      const retained = [...uploaded];
      injectFault = false; referenceCalls = 0;
      if (fault === "changed-during-download") {
        // Model the explicit folder rescan before retrying with the new revision.
        source.revision = "8"; form.set("revision", "8");
      }
      // Explicit employee retry after source availability is restored. No automatic retry.
      await assert.rejects(exports.importShipmentDriveFile!(form), error => {
        assert.ok(error instanceof Error); assert.ok(error.message.includes("success=")); return true;
      });
      assert.equal(registrations, 1);
      assert.equal(uploaded.length, retained.length + 1);
      for (const path of retained) assert.equal(removed.includes(path), false, "uncertain upload remains private for reconciliation");
    }
    if (fault.startsWith("lost-response")) {
      moved = fault === "lost-response-moved";
      await assert.rejects(exports.importShipmentDriveFile!(form), error => {
        assert.ok(error instanceof Error);
        assert.equal(error.message.includes("success="), !moved, "a receipt must not bypass current source membership");
        if (!moved) assert.ok(decodeURIComponent(error.message).includes("квитанция импорта найдена"));
        return true;
      });
      assert.equal(registrations, 1, "retry reuses the saved source receipt, not a second registration");
      assert.equal(uploaded.length, 1, "retry does not upload another temporary object");
    }
  });
}

// «Загрузить отмеченные»: each ticked file is one claimed import with its own confirmed type; a file without a type
// is reported, not guessed; nothing runs without the confirmation.
test("Drive batch upload: one operation per file, untyped files are reported", async () => {
  const shipment = randomUUID(), type = randomUUID(), registered: unknown[] = [], claims: unknown[] = [];
  const bytes = new TextEncoder().encode("%PDF-1.4\ntest");
  const sources: Record<string, { file_id: string; revision: string; present: boolean; imported_document_id: null; imported_revision: null }> = {
    File_a_1234567: { file_id: "File_a_1234567", revision: "3", present: true, imported_document_id: null, imported_revision: null },
    File_b_1234567: { file_id: "File_b_1234567", revision: "4", present: true, imported_document_id: null, imported_revision: null },
  };
  const query = (pick: (id: string) => unknown) => { let id = ""; const q = { select() { return q; }, eq(column: string, value: string) { if (column === "file_id") id = value; return q; }, is() { return q; }, neq() { return q; },
    single: async () => ({ data: pick(id) }), maybeSingle: async () => ({ data: pick(id) }), limit: async () => ({ data: [] }) }; return q; };
  const storage = { upload: async () => ({ error: null }), remove: async () => ({ error: null }), download: async () => ({ data: new Blob([bytes]) }) };
  const supabase = { from: () => query(() => ({ id: shipment })), storage: { from: () => storage } };
  const db = {
    from: (table: string) => query(id => table === "shipment_drive_folders" ? { folder_id: "Drive_folder_123456" } : sources[id]),
    rpc: async (name: string, params: Record<string, unknown>) => {
      if (name === "begin_shipment_drive_operation") { claims.push(params.p_file_id); return { data: { action: "run", attempt: 1 }, error: null }; }
      if (name === "record_shipment_drive_operation") return { data: null, error: null };
      registered.push(params.p_file_id); return { data: params.p_document_id, error: null };
    },
  };
  const dependencies: Record<string, unknown> = {
    "@/lib/agent/shipment-workflow": workflow, "node:crypto": { createHash, randomUUID }, "next/cache": { revalidatePath() {} },
    "next/navigation": { redirect: (url: string) => { throw new Error(url); } },
    "@/lib/auth/access": { requireUser: async () => ({ supabase }) },
    "@/lib/permissions": { loadPermissions: async (_: unknown, names: string[]) => Object.fromEntries(names.map(n => [n, true])) },
    "@/lib/documents/rules": { isUuid }, "@/lib/documents/files": files, "@/lib/documents/processing-status": processingStatus,
    "@/lib/google/shipment-gateway": { shipmentDriveGateway: async () => db }, "@/lib/google/shipment-folder": { insideFolder },
    "@/lib/google/shipment-drive": { isShipmentDriveRoot }, "@/lib/google/folder-reconciliation": { tooLarge }, "@/lib/google/drive-readonly": { DRIVE_ID }, "@/lib/google/document-classify": { DRIVE_BATCH_LIMIT }, "@/lib/errors/public-message": publicMessage, "@/lib/documents/page-reading": { detectFileKind: async () => ({ suggestion: null, reading: { pageCount: 1, pages: [], by: "none" } }) },
    "@/lib/google/drive-server": { shipmentDrive: () => ({
      scopedReference: async (id: string) => ({ ancestors: ["Drive_folder_123456"], version: sources[id].revision }),
      download: async () => ({ blob: new Blob([bytes]), filename: "Synthetic.pdf" }),
    }) },
  };
  const exports: { importShipmentDriveFiles?: (form: FormData) => Promise<void> } = {};
  runInNewContext(action, { exports, require: (name: string) => { assert.ok(name in dependencies, name); return dependencies[name]; }, AbortSignal, Uint8Array, Error });
  const form = new FormData();
  form.set("shipment_id", shipment);
  for (const id of Object.keys(sources)) { form.append("file_id", id); form.set(`revision:${id}`, sources[id].revision); }
  form.set("type:File_a_1234567", type);
  const message = async () => { try { await exports.importShipmentDriveFiles!(form); } catch (error) { return decodeURIComponent((error as Error).message); } return ""; };
  assert.ok((await message()).includes("error=Подтвердите загрузку"), "no confirmation, no upload");
  assert.equal(claims.length, 0);
  form.set("confirm", "yes");
  const result = await message();
  assert.ok(result.includes("error=Загружено для проверки: 1 из 2"), result);
  assert.ok(result.includes("Не выбран тип документа"));
  assert.deepEqual(claims, ["File_a_1234567"]);
  assert.deepEqual(registered, ["File_a_1234567"]);
});

// «Определить по содержимому» (owner decision 09.12.2026): the kind read from the first page becomes the type, and the
// truck of the file's folder gets a link to the document.
test("Drive batch upload: kind by content and the truck of the folder", async () => {
  const cmrType = randomUUID(), otherType = randomUUID(), truck = randomUUID(), links: Record<string, unknown>[] = [], types: unknown[] = [];
  const shipment = randomUUID(), registered: unknown[] = [], claims: unknown[] = [];
  const bytes = new TextEncoder().encode("%PDF-1.4\ntest");
  const sources: Record<string, { file_id: string; revision: string; present: boolean; imported_document_id: null; imported_revision: null }> = {
    File_a_1234567: { file_id: "File_a_1234567", revision: "3", present: true, imported_document_id: null, imported_revision: null },
    File_b_1234567: { file_id: "File_b_1234567", revision: "4", present: true, imported_document_id: null, imported_revision: null },
  };
  const query = (pick: (id: string) => unknown) => { let id = ""; const q = { select() { return q; }, eq(column: string, value: string) { if (column === "file_id") id = value; return q; }, is() { return q; }, neq() { return q; },
    single: async () => ({ data: pick(id) }), maybeSingle: async () => ({ data: pick(id) }), limit: async () => ({ data: [] }) }; return q; };
  const storage = { upload: async () => ({ error: null }), remove: async () => ({ error: null }), download: async () => ({ data: new Blob([bytes]) }) };
  const supabase = { from: (table: string) => {
    if (table === "document_types") { const q = { select: () => q, in: () => q, eq: async () => ({ data: [{ id: cmrType, code: "cmr", name_ru: "CMR" }, { id: otherType, code: "other", name_ru: "Прочий документ" }] }) }; return q; }
    if (table === "document_links") return { insert: async (row: Record<string, unknown>) => { links.push(row); return { error: null }; } };
    if (table === "shipment_transports") return query(() => ({ id: truck }));
    return query(() => ({ id: shipment }));
  }, storage: { from: () => storage } };
  const db = {
    from: (table: string) => query(id => table === "shipment_drive_folders" ? { folder_id: "Drive_folder_123456" } : sources[id]),
    rpc: async (name: string, params: Record<string, unknown>) => {
      if (name === "begin_shipment_drive_operation") { claims.push(params.p_file_id); return { data: { action: "run", attempt: 1 }, error: null }; }
      if (name === "record_shipment_drive_operation") return { data: null, error: null };
      registered.push(params.p_file_id); types.push(params.p_type_id); return { data: params.p_document_id, error: null };
    },
  };
  const dependencies: Record<string, unknown> = {
    "@/lib/agent/shipment-workflow": workflow, "node:crypto": { createHash, randomUUID }, "next/cache": { revalidatePath() {} },
    "next/navigation": { redirect: (url: string) => { throw new Error(url); } },
    "@/lib/auth/access": { requireUser: async () => ({ supabase }) },
    "@/lib/permissions": { loadPermissions: async (_: unknown, names: string[]) => Object.fromEntries(names.map(n => [n, true])) },
    "@/lib/documents/rules": { isUuid }, "@/lib/documents/files": files, "@/lib/documents/processing-status": processingStatus,
    "@/lib/google/shipment-gateway": { shipmentDriveGateway: async () => db }, "@/lib/google/shipment-folder": { insideFolder },
    "@/lib/google/shipment-drive": { isShipmentDriveRoot }, "@/lib/google/folder-reconciliation": { tooLarge }, "@/lib/google/drive-readonly": { DRIVE_ID }, "@/lib/google/document-classify": { DRIVE_BATCH_LIMIT }, "@/lib/errors/public-message": publicMessage, "@/lib/documents/page-reading": { detectFileKind: async () => ({ suggestion: { code: "cmr", reason: "по содержимому: международная накладная CMR" }, reading: { pageCount: 1, pages: [], by: "ocr" } }) },
    "@/lib/google/drive-server": { shipmentDrive: () => ({
      scopedReference: async (id: string) => ({ ancestors: ["Drive_folder_123456"], version: sources[id].revision }),
      download: async () => ({ blob: new Blob([bytes]), filename: "Synthetic.pdf" }),
    }) },
  };
  const exports: { importShipmentDriveFiles?: (form: FormData) => Promise<void> } = {};
  runInNewContext(action, { exports, require: (name: string) => { assert.ok(name in dependencies, name); return dependencies[name]; }, AbortSignal, Uint8Array, Error });
  const form = new FormData();
  form.set("shipment_id", shipment);
  for (const id of Object.keys(sources)) { form.append("file_id", id); form.set(`revision:${id}`, sources[id].revision); }
  form.set("type:File_a_1234567", "auto"); form.set("transport:File_a_1234567", truck);
  const message = async () => { try { await exports.importShipmentDriveFiles!(form); } catch (error) { return decodeURIComponent((error as Error).message); } return ""; };
  form.set("type:File_b_1234567", "not-a-type");
  form.set("confirm", "yes");
  const result = await message();
  assert.ok(result.includes("Загружено для проверки: 1 из 2"), result);
  assert.deepEqual(registered, ["File_a_1234567"]);
  assert.deepEqual(types, [cmrType], "the kind read from the page is the type");
  assert.equal(links.length, 1);
  assert.equal(links[0].entity_type, "shipment_transport");
  assert.equal(links[0].entity_id, truck);
});
