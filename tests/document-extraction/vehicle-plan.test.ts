import assert from "node:assert/strict";
import { test } from "node:test";
import { MAX_NEW_VEHICLES, MIN_PLATE_CONFIDENCE, planVehicles, plateConfidence, plausiblePlate, type ActiveTruck, type PlateDocument } from "../../src/lib/document-extraction/vehicle-plan.ts";
import { proposeFromRead, READ_CERTAIN, READ_UNCERTAIN } from "../../src/lib/ocr/recognize.ts";
import { describeExtractionSummary } from "../../src/lib/document-extraction/summary.ts";

// Synthetic plates only.
const cmr = (documentId: string, plate: string | null, trailer: string | null = null, extra: Partial<PlateDocument> = {}): PlateDocument =>
  ({ documentId, kind: "waybill", plate, trailer, ...extra });
const truck = (id: string, sequence_no: number, vehicle_plate: string | null = null, trailer_plate: string | null = null): ActiveTruck =>
  ({ id, sequence_no, vehicle_plate, trailer_plate });

test("plates that can be a plate", () => {
  assert.equal(plausiblePlate("AB 123 CD"), true);
  assert.equal(plausiblePlate("123ABC01"), true);
  assert.equal(plausiblePlate("CMR"), false);
  assert.equal(plausiblePlate("123456"), false);
  assert.equal(plausiblePlate("ABCDEFGHIJK1"), false);
});

test("two tractors and no vehicles: two vehicles are added, one per tractor", () => {
  const plan = planVehicles([cmr("d1", "AA111A", "TT111"), cmr("d2", "BB222B", "TT222"), { documentId: "d3", kind: "transport_order", plate: "aa 111 a", trailer: "TT111" }], []);
  assert.deepEqual(plan.tractors.map(t => [t.key, t.trailer, t.target.type]), [["AA111A", "TT111", "create"], ["BB222B", "TT222", "create"]]);
  assert.deepEqual([...plan.documentKey], [["d1", "AA111A"], ["d2", "BB222B"], ["d3", "AA111A"]]);
});

test("one tractor with two trailers is one vehicle, and no trailer is guessed", () => {
  const plan = planVehicles([cmr("d1", "AA111A", "TT111"), cmr("d2", "AA111A", "TT999")], []);
  assert.equal(plan.tractors.length, 1);
  assert.equal(plan.tractors[0].trailer, null);
});

test("existing vehicles are reused, empty ones get a plate before a vehicle is added", () => {
  const trucks = [truck("t1", 1, "AA111A"), truck("t2", 2), truck("t3", 3)];
  const plan = planVehicles([cmr("d1", "AA-111-A"), cmr("d2", "BB222B"), cmr("d3", "CC333C"), cmr("d4", "DD444D")], trucks);
  assert.deepEqual(plan.tractors.map(t => [t.key, t.target]), [
    ["AA111A", { type: "existing", transportId: "t1" }],
    ["BB222B", { type: "fill", transportId: "t2" }],
    ["CC333C", { type: "fill", transportId: "t3" }],
    ["DD444D", { type: "create" }],
  ]);
});

test("an empty vehicle a document is already bound to gets that document's tractor", () => {
  const trucks = [truck("t1", 1), truck("t2", 2)];
  const plan = planVehicles([cmr("d1", "AA111A"), cmr("d2", "BB222B", null, { transportId: "t1" })], trucks);
  assert.deepEqual(plan.tractors.map(t => [t.key, t.target]), [
    ["AA111A", { type: "fill", transportId: "t2" }],
    ["BB222B", { type: "fill", transportId: "t1" }],
  ]);
});

test("the trailer of a vehicle is not a new vehicle", () => {
  const plan = planVehicles([cmr("d1", "TT111"), { documentId: "d2", kind: "vehicle_document", plate: "TT111", trailer: null }], [truck("t1", 1, "AA111A", "TT111")]);
  assert.equal(plan.tractors.length, 0);
  assert.deepEqual([...plan.documentKey], [["d1", "truck:t1"], ["d2", "truck:t1"]]);
});

test("a registration certificate binds to a tractor but never adds a vehicle", () => {
  const alone = planVehicles([{ documentId: "d1", kind: "vehicle_document", plate: "ZZ999Z", trailer: null }], []);
  assert.equal(alone.tractors.length, 0);
  assert.equal(alone.documentKey.size, 0);
  const withCmr = planVehicles([{ documentId: "d1", kind: "vehicle_document", plate: "AA111A", trailer: null }, cmr("d2", "AA111A")], []);
  assert.deepEqual([...withCmr.documentKey].sort(), [["d1", "AA111A"], ["d2", "AA111A"]]);
  assert.equal(withCmr.tractors.length, 1);
});

test("doubtful readings, other documents and misreads do not add vehicles", () => {
  const plan = planVehicles([
    cmr("d1", "AA111A", null, { confidence: 0.55 }),
    { documentId: "d2", kind: "invoice", plate: "BB222B", trailer: null },
    cmr("d3", "CMR"),
    cmr("d4", null),
  ], []);
  assert.equal(plan.tractors.length, 0);
  assert.equal(plan.documentKey.size, 0);
  const many = planVehicles(Array.from({ length: MAX_NEW_VEHICLES + 2 }, (_, i) => cmr(`d${i}`, `AB${100 + i}C`)), []);
  assert.equal(many.tractors.length, MAX_NEW_VEHICLES);
  assert.equal(many.documentKey.size, MAX_NEW_VEHICLES);
});

test("a plate Claude marked as hard to read waits for the employee; a clearly read one adds the vehicle", () => {
  // The reading as Claude returns it, through the same conversion as the recognition.
  const plateOf = (certain: boolean) => proposeFromRead({ kind: "waybill", fields: [{ key: "vehicle_plate", value: "AA111A", certain }], card: [], language: null }, "waybill")
    .result.evidence.vehicle_plate?.confidence;
  assert.equal(plateOf(false), READ_UNCERTAIN);
  assert.equal(plateOf(true), READ_CERTAIN);
  assert.ok(READ_UNCERTAIN < MIN_PLATE_CONFIDENCE && READ_CERTAIN >= MIN_PLATE_CONFIDENCE);
  const doubtful = planVehicles([cmr("d1", "AA111A", null, { confidence: plateOf(false) })], []);
  assert.equal(doubtful.tractors.length, 0);
  assert.equal(doubtful.documentKey.size, 0);
  const clear = planVehicles([cmr("d1", "AA111A", null, { confidence: plateOf(true) })], []);
  assert.deepEqual(clear.tractors.map(t => [t.key, t.target.type]), [["AA111A", "create"]]);
});

test("the threshold: the weakest plate pattern of the text rules passes, anything below it does not", () => {
  assert.equal(planVehicles([cmr("d1", "AA111A", null, { confidence: 0.6 })], []).tractors.length, 0);
  assert.equal(planVehicles([cmr("d1", "AA111A", null, { confidence: 0.64 })], []).tractors.length, 0);
  assert.equal(planVehicles([cmr("d1", "AA111A", null, { confidence: 0.65 })], []).tractors.length, 1);
  assert.equal(planVehicles([cmr("d1", "AA111A", null, { confidence: 0.75 })], []).tractors.length, 1);
});

test("a plate an employee confirmed counts whatever the reading's own confidence was", () => {
  const evidence = { vehicle_plate: { confidence: READ_UNCERTAIN } };
  assert.equal(plateConfidence(true, evidence), null);
  assert.equal(plateConfidence(false, evidence), READ_UNCERTAIN);
  assert.equal(plateConfidence(false, {}), null);
  assert.equal(plateConfidence(false, null), null);
  assert.equal(planVehicles([cmr("d1", "AA111A", null, { confidence: plateConfidence(true, evidence) })], []).tractors.length, 1);
  assert.equal(planVehicles([cmr("d1", "AA111A", null, { confidence: plateConfidence(false, evidence) })], []).tractors.length, 0);
});

test("the recognition summary names what was done with the vehicles", () => {
  const text = describeExtractionSummary({ ready: 2, review: 0, failed: 0, vehicles: { created: 2, filled: 0, bound: 3 } });
  assert.match(text, /добавлено 2, документов привязано 3 — проверьте во вкладке «Доставка»/);
  assert.doesNotMatch(describeExtractionSummary({ ready: 1, review: 0, failed: 0, vehicles: { created: 0, filled: 0, bound: 0 } }), /Автомобили/);
});
