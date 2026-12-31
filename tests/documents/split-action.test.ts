import { describe, it, mock } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import ts from "typescript";
import { PDFDocument } from "pdf-lib";
import * as files from "../../src/lib/documents/files.ts";
import * as operations from "../../src/lib/documents/operations.ts";
import * as pdfPagesModule from "../../src/lib/documents/pdf-pages.ts";
import * as splitPlan from "../../src/lib/documents/split-plan.ts";
import { isUuid } from "../../src/lib/documents/rules.ts";

// «Разделить по страницам» after a failure (audit 10.12.2026, К1): a repeated split must find the parts it registered
// before, not register them again. The real action runs with the real document rules and PDF cutting; the database,
// Storage and the clock are replaced. Synthetic PDF only.
const nativeRequire = createRequire(import.meta.url);
const actionCode = ts.transpileModule(readFileSync(new URL("../../src/app/shipments/split-actions.ts", import.meta.url), "utf8"), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;

async function syntheticScan(texts: string[]) {
  const pdf = await PDFDocument.create();
  for (const text of texts) pdf.addPage([300, 300]).drawText(text, { x: 20, y: 150, size: 14 });
  return new Uint8Array(await pdf.save());
}

// One page placed twice: the two pages of the scan are the same bytes.
async function scanOfOnePageTwice(text: string) {
  const one = await PDFDocument.create();
  one.addPage([300, 300]).drawText(text, { x: 20, y: 150, size: 14 });
  const pdf = await PDFDocument.create();
  for (const page of await pdf.copyPages(one, [0, 0])) pdf.addPage(page);
  return new Uint8Array(await pdf.save());
}

const sha256Hex = async (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

type Fault = "" | "record" | "upload-second";

function harness(scan: Uint8Array<ArrayBuffer>) {
  const shipment = randomUUID(), document = randomUUID(), version = randomUUID();
  const registered: { id: string; checksum: string; title: string; trucks: string[] }[] = [], truck = randomUUID();
  const recordCalls: { document_id: string; first_page: number; last_page: number }[][] = [];
  let fault: Fault = "";
  let uploads = 0;
  const types = [{ id: randomUUID(), code: "invoice", name_ru: "Инвойс" }, { id: randomUUID(), code: "cmr", name_ru: "CMR" }];
  // A chainable query whose result is the given rows (awaited, or as one row).
  const query = (data: unknown) => {
    const chain: Record<string, unknown> = {};
    for (const name of ["select", "eq", "is", "in", "neq"]) chain[name] = () => chain;
    chain.maybeSingle = async () => ({ data });
    chain.then = (resolve: (value: unknown) => unknown) => resolve({ data });
    return chain;
  };
  const supabase = {
    from: (table: string) => {
      if (table === "documents") return query({ id: document, title: "Скан поставки", current_version: 1, archived_at: null,
        versions: [{ id: version, version_number: 1, is_current: true, storage_path: "synthetic/scan.pdf", mime_type: "application/pdf", original_filename: "scan.pdf" }] });
      if (table === "shipment_transports") return query([{ id: truck }]);
      if (table === "document_links") return query([{ entity_id: truck }]);
      if (table === "document_types") return query(types);
      throw new Error(`unexpected table ${table}`);
    },
    storage: { from: () => ({ download: async () => ({ data: new Blob([scan]) }) }) },
    rpc: async (name: string, params: { p_parts: { document_id: string; first_page: number; last_page: number }[] }) => {
      assert.equal(name, "record_shipment_document_split");
      recordCalls.push(params.p_parts);
      if (fault === "record") return { data: null, error: { message: "SYNTH connection lost" } };
      return { data: params.p_parts.length, error: null };
    },
  };
  const gateway: operations.DocumentGateway = {
    permissions: async () => ({ view: true, create: true, update: true, approve: false, archive: false, manage_types: false, manage_requirements: false, share_external: false }),
    findDocumentWithChecksum: async checksum => registered.find(row => row.checksum === checksum) ?? null,
    getDocumentState: async () => null,
    uploadFile: async () => (fault === "upload-second" && ++uploads === 2 ? { message: "SYNTH storage unavailable" } : null),
    removeFile: async () => {},
    registerDocument: async input => { registered.push({ id: input.document_id, checksum: input.checksum_sha256, title: input.title, trucks: input.links.filter(link => link.entity_type === "shipment_transport").map(link => link.entity_id) }); return null; },
    insertVersion: async () => null,
    archiveDocument: async () => null,
    restoreDocument: async () => null,
    getVersionFile: async () => null,
    createSignedUrl: async () => null,
    recordDownload: async () => {},
  };
  const dependencies: Record<string, unknown> = {
    "next/cache": { revalidatePath() {} },
    "next/navigation": { redirect: (url: string) => { throw new Error(`REDIRECT ${url}`); } },
    "@/lib/auth/access": { requireUser: async () => ({ supabase, user: { id: randomUUID() } }) },
    "@/lib/documents/files": files,
    "@/lib/documents/operations.ts": operations,
    "@/lib/documents/pdf-pages": pdfPagesModule,
    "@/lib/documents/rules.ts": { isUuid },
    "@/lib/documents/split-plan": splitPlan,
    "@/lib/documents/supabase-gateway.ts": { createDocumentGateway: () => gateway, randomHex: () => randomUUID().replace(/-/g, ""), sha256Hex },
    "@/lib/errors/public-message": { publicErrorMessage: (_: unknown, fallback: string) => fallback },
    "@/lib/permissions": { loadPermissions: async (_: unknown, names: string[]) => Object.fromEntries(names.map(name => [name, true])) },
  };
  const mod = { exports: {} as { splitShipmentDocumentAction: (form: FormData) => Promise<void> } };
  new Function("require", "module", "exports", actionCode)((id: string) => (id in dependencies ? dependencies[id] : nativeRequire(id)), mod, mod.exports);

  async function split(kinds: string[], starts: boolean[], withFault: Fault) {
    fault = withFault; uploads = 0;
    const form = new FormData();
    form.set("shipment_id", shipment); form.set("document_id", document); form.set("version_id", version);
    form.set("page_count", String(kinds.length));
    kinds.forEach((kind, index) => { form.set(`kind:${index + 1}`, kind); if (starts[index]) form.set(`start:${index + 1}`, "yes"); });
    try { await mod.exports.splitShipmentDocumentAction(form); } catch (error) { return decodeURIComponent((error as Error).message); }
    throw new Error("the action always redirects");
  }
  return { split, registered, recordCalls, truck };
}

describe("split a scan: a repeated attempt after a failure", () => {
  const kinds = ["invoice", "invoice", "cmr", "cmr"];
  const starts = [true, false, true, false];

  it("registers no part twice when recording the split failed", async () => {
    mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-12-10T09:00:00Z") });
    try {
      const run = harness(await syntheticScan(["Invoice No 7 page 1", "Invoice No 7 page 2", "CMR page 1", "CMR page 2"]));
      const first = await run.split(kinds, starts, "record");
      assert.match(first, /error=Части загружены, но разделение не записано/);
      assert.equal(run.registered.length, 2);
      assert.deepEqual(run.registered.map(row => row.trucks), [[run.truck], [run.truck]], "each part stays with the vehicle of the scan");
      // The employee repeats a few minutes later: the time written into a new PDF would differ by now.
      mock.timers.tick(5 * 60_000);
      const second = await run.split(kinds, starts, "");
      assert.match(second, /success=Файл разделён на 2 документа: стр\. 1–2, стр\. 3–4/);
      assert.equal(run.registered.length, 2, "the repeat registers nothing new");
      assert.deepEqual(run.recordCalls[1], run.recordCalls[0], "the same parts are recorded");
      assert.deepEqual(run.recordCalls[1].map(part => part.document_id), run.registered.map(row => row.id));
    } finally {
      mock.timers.reset();
    }
  });

  it("registers no part twice when a later part did not upload", async () => {
    mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-12-10T09:00:00Z") });
    try {
      const run = harness(await syntheticScan(["Invoice No 8 page 1", "Invoice No 8 page 2", "CMR page 1", "CMR page 2"]));
      const first = await run.split(kinds, starts, "upload-second");
      assert.match(first, /error=CMR \(стр\. 3–4\) не загружен.*Уже загруженные части сохранены/);
      assert.equal(run.registered.length, 1);
      assert.equal(run.recordCalls.length, 0, "nothing recorded while a part is missing");
      mock.timers.tick(5 * 60_000);
      await run.split(kinds, starts, "");
      assert.equal(run.registered.length, 2, "only the missing part is registered");
      assert.deepEqual(run.recordCalls[0].map(part => part.document_id), run.registered.map(row => row.id));
    } finally {
      mock.timers.reset();
    }
  });

  it("says so when two parts are the same pages, instead of a database refusal", async () => {
    const run = harness(await scanOfOnePageTwice("CMR copy"));
    const result = await run.split(["cmr", "cmr"], [true, true], "");
    assert.match(result, /error=CMR \(стр\. 2\) совпадает с другой частью файла/);
    assert.equal(run.registered.length, 1);
    assert.equal(run.recordCalls.length, 0);
  });
});

describe("pdfPages", () => {
  it("gives the same bytes for the same pages at any time", async () => {
    const scan = await syntheticScan(["one", "two", "three"]);
    mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-12-10T09:00:00Z") });
    try {
      const before = await pdfPagesModule.pdfPages(scan, [2, 3]);
      mock.timers.tick(24 * 3600_000);
      const after = await pdfPagesModule.pdfPages(scan, [2, 3]);
      assert.deepEqual(after, before);
      assert.equal(await pdfPagesModule.pdfPageCount(after), 2);
    } finally {
      mock.timers.reset();
    }
  });
});
