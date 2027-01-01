import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { test } from "node:test";
import ts from "typescript";
import { documentTrucks, emptyTruckFields, folderTrucks, freightPayees, type PlacedDocument, type TruckCard } from "../../src/lib/document-extraction/document-truck.ts";
import { transportFolder } from "../../src/lib/google/document-classify.ts";

const truck = (id: string, sequence_no: number, more: Partial<TruckCard> = {}): TruckCard => ({ id, sequence_no, vehicle_plate: null, trailer_plate: null,
  driver_name: null, driver_phone: null, driver_document: null, vehicle_make: null, trailer_make: null, ...more });
const doc = (documentId: string, more: Partial<PlacedDocument> = {}): PlacedDocument => ({ documentId, type: "other", readingTruck: null, linkedTrucks: [], keep: false,
  plate: null, trailer: null, confidence: null, path: null, ...more });
const first = truck("t1", 1, { vehicle_plate: "AA111A", trailer_plate: "T 100 01" }), second = truck("t2", 2, { vehicle_plate: "BB222B", trailer_plate: "T 200 02" });
const placed = (documents: PlacedDocument[], trucks = [first, second]) => Object.fromEntries([...documentTrucks(documents, trucks)].map(([id, item]) => [id, `${item.transportId}:${item.by}`]));

test("the folder of a file is named as it stands on Drive", () => {
  assert.deepEqual(transportFolder("1 машина ЗАКУП / Перевозка / паспорт.pdf"), { number: 1, folder: "1 машина ЗАКУП" });
  assert.equal(transportFolder("Закуп / 2 машина.pdf"), null, "a file name is not a folder");
});

test("a driver's passport names no plate: its folder names the truck", () => {
  const result = documentTrucks([doc("passport", { type: "driver_document", path: "1 машина ЗАКУП / Перевозка / паспорт.pdf" })], [first, second]);
  assert.deepEqual(result.get("passport"), { transportId: "t1", by: "folder", reason: "Nexus: файл лежит в папке «1 машина ЗАКУП», это автомобиль №1" });
});

test("a plate in the document decides before the folder; a doubtful plate does not", () => {
  const path = "1 машина / скан.pdf";
  assert.deepEqual(placed([doc("a", { plate: "bb 222-b", path })]), { a: "t2:plate" });
  assert.deepEqual(placed([doc("a", { plate: "BB222B", confidence: 0.6, path })]), { a: "t1:folder" });
  assert.deepEqual(placed([doc("trailer", { trailer: "T20002" })]), { trailer: "t2:plate" });
  assert.deepEqual(placed([doc("certificate", { plate: "T20002" })]), { certificate: "t2:plate" }, "the certificate of a trailer");
  assert.deepEqual(placed([doc("other tractor", { plate: "CC333C", trailer: "T20002" })]), {}, "a tractor no truck has is not placed by its trailer");
});

test("what an employee settled stays", () => {
  const path = "1 машина / скан.pdf";
  assert.deepEqual(placed([doc("bound", { readingTruck: "t2", plate: "AA111A", path })]), { bound: "t2:reading" });
  assert.deepEqual(placed([doc("linked", { linkedTrucks: ["t2"], plate: "AA111A", path })]), { linked: "t2:link" });
  assert.deepEqual(placed([doc("whole", { keep: true, plate: "AA111A", path })]), {});
  assert.deepEqual(placed([doc("both", { linkedTrucks: ["t1", "t2"], path })]), {});
  assert.deepEqual(placed([doc("cancelled", { linkedTrucks: ["gone"], path })]), { cancelled: "t1:folder" });
});

test("contracts and sticker layouts stay with the whole shipment though filed with a truck", () => {
  const path = "2 машина / Растаможка / файл.pdf";
  assert.deepEqual(placed([doc("c", { type: "supplier_contract", path }), doc("s", { type: "sticker_layout", path }), doc("i", { type: "invoice", path })]), { i: "t2:folder" });
});

test("a folder belongs to the truck its documents name, not to the truck with its number", () => {
  const documents = [doc("cmr", { plate: "BB222B", path: "1 машина / CMR.pdf" }), doc("passport", { path: "1 машина / паспорт.pdf" }), doc("other", { path: "2 машина / счёт.pdf" })];
  assert.deepEqual(placed(documents), { cmr: "t2:plate", passport: "t2:folder" }, "the truck of folder 1 is not given to folder 2");
  assert.deepEqual(placed([...documents, doc("cmr2", { plate: "AA111A", path: "2 машина / CMR.pdf" })]), { cmr: "t2:plate", passport: "t2:folder", other: "t1:folder", cmr2: "t1:plate" });
});

test("a folder whose documents name two trucks, or a truck that is not there, is left to the employee", () => {
  assert.deepEqual(placed([doc("a", { plate: "AA111A", path: "1 машина / a.pdf" }), doc("b", { plate: "BB222B", path: "1 машина / b.pdf" }), doc("c", { path: "1 машина / c.pdf" })]), { a: "t1:plate", b: "t2:plate" });
  assert.deepEqual(placed([doc("c", { path: "3 машина / c.pdf" }), doc("d", { path: "Продажа / d.pdf" }), doc("e")]), {});
  // The plate outweighs a document somebody bound differently.
  assert.deepEqual([...folderTrucks([{ path: "1 машина / a.pdf", plateTruck: "t1", knownTruck: "t1" }, { path: "1 машина / b.pdf", plateTruck: null, knownTruck: "t2" }], [first, second])], [[1, "t1"]]);
});

test("a late document fills only the empty fields of its truck", () => {
  const passport = { kind: "driver_document", values: { driver_name: "Тестов Тест", driver_document: "паспорт 000" } };
  const certificate = { kind: "vehicle_document", values: { vehicle_plate: "AA111A", vehicle_make: "VOLVO", carrier_name: "Владелец тягача" } };
  assert.deepEqual(emptyTruckFields(first, [passport, certificate]), { driver_name: "Тестов Тест", driver_document: "паспорт 000", vehicle_make: "VOLVO" }, "the owner of a tractor is not its carrier");
  assert.deepEqual(emptyTruckFields({ ...first, driver_name: "Иванов", vehicle_make: "DAF" }, [passport, certificate]), { driver_document: "паспорт 000" });
  assert.deepEqual(emptyTruckFields(second, [certificate]), {}, "a make comes only with the plate of that truck");
  assert.deepEqual(emptyTruckFields(first, [passport, { kind: "waybill", values: { driver_name: "Другой Водитель" } }]), { driver_document: "паспорт 000" }, "two different drivers");
  assert.deepEqual(emptyTruckFields(first, [passport, { kind: "waybill", values: { driver_name: "тестов  тест" } }]).driver_document, "паспорт 000");
});

test("who is paid for a truck comes from its transport orders, into an empty field only", () => {
  const trucks = [{ id: "t1", freight_payee: null }, { id: "t2", freight_payee: "ТОО «Вписан»" }, { id: "t3", freight_payee: " " }];
  const order = (trucks: string[], payee: string | null, confidence: number | null = 0.85) => ({ trucks, payee, confidence });
  assert.deepEqual([...freightPayees(trucks, [order(["t1", "t2"], "ТОО «Тест»"), order(["t3"], "ИП Тест")])], [["t1", "ТОО «Тест»"], ["t3", "ИП Тест"]], "one order may be for several trucks");
  assert.equal(freightPayees(trucks, [order(["t1"], "ТОО «Тест»"), order(["t1"], "ТОО Тест", null)]).get("t1"), "ТОО «Тест»", "one company written in two ways");
  assert.equal(freightPayees(trucks, [order(["t1"], "ТОО «Тест»"), order(["t1"], "ТОО «Другой»")]).size, 0, "two companies: the employee decides");
  assert.equal(freightPayees(trucks, [order(["t1"], "ТОО «Тест»", 0.6), order([], "ТОО «Тест»"), order(["t1"], null)]).size, 0, "hard to read, of no truck, without a name");
});

// The module that stores the trucks, on a fake database.
const compiled = ts.transpileModule(readFileSync(new URL("../../src/lib/document-extraction/place-documents.ts", import.meta.url), "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
const requireNative = createRequire(import.meta.url);
type Row = Record<string, unknown>;
function service(tables: Record<string, Row[]>, folders: Row[] | null) {
  const calls: { name: string; args: Row }[] = [];
  const query = (table: string, rows: Row[]) => {
    let result = rows, change: Row | null = null;
    const self: Record<string, unknown> = {
      select: () => self, or: () => self, order: () => self, limit: () => self,
      eq: (key: string, value: unknown) => { result = result.filter(row => row[key] === value); return self; },
      neq: (key: string, value: unknown) => { result = result.filter(row => row[key] !== value); return self; },
      in: (key: string, values: unknown[]) => { result = result.filter(row => values.includes(row[key])); return self; },
      is: (key: string, value: unknown) => { result = result.filter(row => (row[key] ?? null) === value); return self; },
      not: (key: string) => { result = result.filter(row => row[key] != null); return self; },
      range: (from: number, to: number) => Promise.resolve({ data: result.slice(from, to + 1), error: null }),
      maybeSingle: () => Promise.resolve({ data: result[0] ?? null, error: null }),
      insert: (args: Row) => { calls.push({ name: `insert ${table}`, args }); return Promise.resolve({ error: null }); },
      update: (args: Row) => { change = args; return self; },
      then: (resolve: (value: unknown) => unknown) => { if (change) calls.push({ name: `update ${table}`, args: { ids: result.map(row => row.id), ...change } }); return Promise.resolve({ data: result, error: null }).then(resolve); },
    };
    return self;
  };
  const db = { from: (table: string) => query(table, tables[table] ?? []), rpc: (name: string, args: Row) => { calls.push({ name, args }); return Promise.resolve({ error: null }); } };
  const loaded = { exports: {} as { placeDocuments: (db: unknown, id: string, corrected?: unknown) => Promise<number>; moveTruckLink: (db: unknown, move: Row) => Promise<void> } };
  new Function("require", "module", "exports", compiled)((id: string) => {
    if (id === "server-only") return {};
    if (id === "@/lib/google/shipment-gateway") return { shipmentDriveGateway: async () => { if (!folders) throw Error("no access"); return { from: () => query("shipment_drive_files", folders) }; } };
    if (id === "@/lib/supabase/select-all") return requireNative("../../src/lib/supabase/select-all.ts");
    return requireNative("../../src/lib/document-extraction/document-truck.ts");
  }, loaded, loaded.exports);
  return { calls, run: (corrected?: unknown) => loaded.exports.placeDocuments(db, "s1", corrected), move: (transportId: string | null) => loaded.exports.moveTruckLink(db, { shipmentId: "s1", extractionId: "e1", transportId, userId: "u1" }) };
}
const link = (id: string, document_id: string, type: string) => ({ id, document_id, entity_type: "shipment", entity_id: "s1", removed_at: null, document: { archived_at: null, status: "approved", type: { code: type } } });
const reading = (id: string, document_id: string, status: string, more: Row = {}) => ({ id, document_id, shipment_id: "s1", shipment_transport_id: null, status, source_kind: "driver_document", confirmed_data: {}, ...more });
const base = () => ({
  shipments: [{ id: "s1", status: "in_transit", is_locked: false }] as Row[],
  shipment_transports: [{ ...first, shipment_id: "s1", status: "arrived" }, { ...second, shipment_id: "s1", status: "arrived" }] as Row[],
  document_links: [link("l1", "passport", "driver_document")] as Row[],
  shipment_source_extractions: [reading("e1", "passport", "confirmed", { confirmed_data: { driver_name: "Тестов Тест" } })] as Row[],
  shipment_source_context_history: [] as Row[],
});
const inFolder = [{ file_id: "f1", path: "1 машина / паспорт.pdf", imported_document_id: "passport", shipment_id: "s1" }];

test("a confirmed passport loaded before the trucks gets its truck and fills the driver once", async () => {
  const first = service(base(), inFolder);
  assert.equal(await first.run(), 1);
  assert.deepEqual(first.calls, [
    { name: "insert document_links", args: { document_id: "passport", entity_type: "shipment_transport", entity_id: "t1", link_role: "related" } },
    { name: "update_shipment_transport", args: { p_transport_id: "t1", p_changes: { driver_name: "Тестов Тест" } } },
  ]);
  // Linked already: a driver the employee has cleared since is not written again.
  const again = base();
  again.document_links.push({ id: "l2", document_id: "passport", entity_type: "shipment_transport", entity_id: "t1", removed_at: null });
  const next = service(again, inFolder);
  assert.equal(await next.run(), 0);
  assert.deepEqual(next.calls, []);
});

test("an unconfirmed reading is bound with the reason; a link an employee removed is not put back", async () => {
  const tables = base();
  tables.shipment_source_extractions = [reading("e1", "passport", "extracted")];
  const bound = service(tables, inFolder);
  assert.equal(await bound.run(), 1);
  assert.deepEqual(bound.calls[0], { name: "assign_source_extraction_transport", args: { p_extraction_id: "e1", p_transport_id: "t1", p_reason: "Nexus: файл лежит в папке «1 машина», это автомобиль №1" } });
  tables.document_links.push({ id: "l2", document_id: "passport", entity_type: "shipment_transport", entity_id: "t2", removed_at: "2027-01-01" });
  const removed = service(tables, inFolder);
  assert.equal(await removed.run(), 0);
  assert.deepEqual(removed.calls, []);
});

test("an order names who is paid for its truck; what an employee wrote or confirmed stays", async () => {
  const order = (more: Row = {}) => ({ ...base(), document_links: [link("l1", "order", "transport_order")], shipment_source_extractions: [reading("e1", "order", "extracted", { source_kind: "transport_order", payee: "ТОО «Тест»", payee_confidence: "0.85", ...more })] });
  const files = [{ file_id: "f1", path: "2 машина / Перевозка / заявка.pdf", imported_document_id: "order", shipment_id: "s1" }];
  const fills = (calls: { name: string; args: Row }[]) => calls.filter(call => call.name === "update_shipment_transport").map(call => call.args);
  const paid = service(order(), files);
  await paid.run();
  assert.deepEqual(fills(paid.calls), [{ p_transport_id: "t2", p_changes: { freight_payee: "ТОО «Тест»" } }]);
  // The type of the document says it is an order, whatever it was read as; the confirmed name wins over the reading.
  const confirmed = service(order({ status: "confirmed", source_kind: "invoice", confirmed_data: { freight_payee: "ТОО «Исправлен»" } }), files);
  await confirmed.run();
  assert.deepEqual(fills(confirmed.calls), [{ p_transport_id: "t2", p_changes: { freight_payee: "ТОО «Исправлен»" } }]);
  const written = order(); written.shipment_transports[1].freight_payee = "ТОО «Вписан»";
  const cmr = order({ source_kind: "waybill" }); cmr.document_links = [link("l1", "order", "cmr")];
  for (const tables of [written, cmr, order({ payee_confidence: "0.6" })]) { const none = service(tables, files); await none.run(); assert.deepEqual(fills(none.calls), []); }
  // While the order is being confirmed its values are written by the confirmation itself.
  const confirming = service(order(), files);
  await confirming.run({ extractionId: "e1", values: { freight_payee: "ТОО «Исправлен»" } });
  assert.deepEqual(fills(confirming.calls), []);
});

test("nothing happens without folders, in a closed shipment, or after «вся поставка» chosen by an employee", async () => {
  const closed = base(); closed.shipments[0].status = "closed";
  const chosen = base(); chosen.shipment_source_context_history.push({ id: "h1", extraction_id: "e1", new_transport_id: null });
  for (const [tables, folders] of [[base(), null], [closed, inFolder], [chosen, inFolder]] as const) {
    const none = service(tables, folders as Row[] | null);
    assert.equal(await none.run(), 0);
    assert.deepEqual(none.calls, []);
  }
});

test("a plate put right while confirming binds the document before it is confirmed", async () => {
  const tables = base();
  tables.shipment_source_extractions = [reading("e1", "passport", "needs_review", { plate: "AA11lA", plate_confidence: "0.6" })];
  const fixed = service(tables, []);
  assert.equal(await fixed.run({ extractionId: "e1", values: { vehicle_plate: "AA111A" } }), 1);
  assert.equal(fixed.calls[0].args.p_transport_id, "t1");
  tables.shipment_source_extractions[0].shipment_transport_id = "t2";
  const settled = service(tables, []);
  assert.equal(await settled.run({ extractionId: "e1", values: { vehicle_plate: "AA111A" } }), 0);
  assert.deepEqual(settled.calls, []);
});

test("the link of a document follows the truck an employee chose", async () => {
  const truckLink = (id: string, entity_id: string) => ({ id, document_id: "passport", entity_type: "shipment_transport", entity_id, removed_at: null });
  const moved = async (links: Row[], transportId: string | null) => {
    const tables = base(); tables.document_links.push(...links);
    const one = service(tables, null); await one.move(transportId);
    return one.calls.map(call => call.name.startsWith("update") ? `${call.name} ${call.args.ids} by ${call.args.removed_by}` : `${call.name} ${call.args.entity_id}`);
  };
  assert.deepEqual(await moved([truckLink("l2", "t1")], "t2"), ["update document_links l2 by u1", "insert document_links t2"]);
  assert.deepEqual(await moved([truckLink("l2", "t1")], null), ["update document_links l2 by u1"], "the whole shipment");
  assert.deepEqual(await moved([], "t1"), ["insert document_links t1"]);
  assert.deepEqual(await moved([truckLink("l2", "t1")], "t1"), []);
  assert.deepEqual(await moved([truckLink("l2", "t1"), truckLink("l3", "t2")], "t1"), [], "a document of both trucks");
});
