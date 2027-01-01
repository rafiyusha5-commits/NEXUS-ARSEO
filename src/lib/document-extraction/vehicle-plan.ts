// Vehicles of a shipment from the carrier's documents (owner request 13.12.2026: «тянуть все», one vehicle per tractor).
// Every distinct tractor plate in a CMR or a transport order is one vehicle: a vehicle with that plate is reused, an
// empty vehicle (no plate yet) gets it, otherwise a vehicle is added. Different trailers behind one tractor are still
// one vehicle. A plate that is the trailer of a vehicle belongs to that vehicle. Pure: no database here.

export type PlateDocument = {
  documentId: string;
  /** Source kind of the reading: waybill, transport_order, vehicle_document… */
  kind: string;
  plate: string | null;
  trailer: string | null;
  /** Confidence of the plate in the reading; null when an employee confirmed the reading or none is known. */
  confidence?: number | null;
  /** The vehicle the document is already bound to (by an employee, a Drive subfolder or an earlier reading). */
  transportId?: string | null;
};
export type ActiveTruck = { id: string; sequence_no: number; vehicle_plate: string | null; trailer_plate: string | null };
export type TractorTarget = { type: "existing"; transportId: string } | { type: "fill"; transportId: string } | { type: "create" };
export type Tractor = { key: string; plate: string; trailer: string | null; target: TractorTarget };
export type VehiclePlan = {
  tractors: Tractor[];
  /** Document → key of its tractor (Tractor.key), or `truck:<id>` when its plate is the trailer of a vehicle. */
  documentKey: Map<string, string>;
};

/** Documents that name the tractor of one vehicle; a registration certificate may be the trailer's, so it only binds. */
const COUNTING_KINDS = new Set(["waybill", "transport_order"]);
const BINDING_KINDS = new Set([...COUNTING_KINDS, "vehicle_document"]);
/** More new vehicles than this from one reading is a misread, not a convoy. */
export const MAX_NEW_VEHICLES = 6;
/**
 * The least confidence of a tractor plate that adds or binds a vehicle on its own. The weakest plate pattern of the
 * text rules gives 0.65. Below it, and so left for the employee: a value that does not look like a plate (0.55), a
 * plate Claude marked as hard to read (READ_UNCERTAIN in src/lib/ocr/recognize.ts, 0.6) and a plate read from a
 * picture without a measured score (0.6).
 */
export const MIN_PLATE_CONFIDENCE = 0.65;

/** Confidence of the plate of a reading: none for a reading an employee confirmed, the reading's own otherwise. */
export function plateConfidence(confirmed: boolean, evidence: Record<string, { confidence?: number }> | null | undefined, field: "vehicle_plate" | "trailer_plate" = "vehicle_plate") {
  if (confirmed) return null;
  const value = evidence?.[field]?.confidence;
  return typeof value === "number" ? value : null;
}

export const plateKey = (value: unknown) => String(value ?? "").toUpperCase().replace(/[^A-ZА-ЯЁ0-9]/gu, "");
export function plausiblePlate(value: unknown) {
  const key = plateKey(value);
  return key.length >= 5 && key.length <= 10 && /\d/u.test(key) && /[A-ZА-ЯЁ]/u.test(key);
}

export function planVehicles(documents: PlateDocument[], trucks: ActiveTruck[]): VehiclePlan {
  const usable = documents.filter(document => BINDING_KINDS.has(document.kind) && plausiblePlate(document.plate)
    && (document.confidence === undefined || document.confidence === null || document.confidence >= MIN_PLATE_CONFIDENCE));
  const byPlate = new Map(trucks.filter(truck => plausiblePlate(truck.vehicle_plate)).map(truck => [plateKey(truck.vehicle_plate), truck]));
  const byTrailer = new Map(trucks.filter(truck => plausiblePlate(truck.trailer_plate)).map(truck => [plateKey(truck.trailer_plate), truck]));
  const empty = trucks.filter(truck => !plateKey(truck.vehicle_plate)).sort((a, b) => a.sequence_no - b.sequence_no);
  const documentKey = new Map<string, string>();
  const groups = new Map<string, { plate: string; trailers: Map<string, string>; bound: Set<string> }>();

  // Tractors first, so a registration certificate finds a tractor named by a CMR of the same reading.
  const ordered = [...usable.filter(document => COUNTING_KINDS.has(document.kind)), ...usable.filter(document => !COUNTING_KINDS.has(document.kind))];
  for (const document of ordered) {
    const key = plateKey(document.plate);
    const trailerOf = byTrailer.get(key);
    if (trailerOf && !byPlate.has(key)) { documentKey.set(document.documentId, `truck:${trailerOf.id}`); continue; }
    if (!COUNTING_KINDS.has(document.kind) && !byPlate.has(key) && !groups.has(key)) continue;
    documentKey.set(document.documentId, key);
    const group = groups.get(key) ?? { plate: String(document.plate).trim(), trailers: new Map<string, string>(), bound: new Set<string>() };
    if (document.transportId) group.bound.add(document.transportId);
    if (COUNTING_KINDS.has(document.kind) && plausiblePlate(document.trailer) && plateKey(document.trailer) !== key) {
      group.trailers.set(plateKey(document.trailer), String(document.trailer).trim());
    }
    groups.set(key, group);
  }

  const tractors: Tractor[] = [];
  let created = 0;
  // Empty vehicles a new tractor's documents are bound to are kept for that tractor.
  const claimed = new Set<string>();
  for (const [key, group] of groups) if (!byPlate.has(key) && group.bound.size === 1) claimed.add([...group.bound][0]);
  for (const [key, group] of groups) {
    // One trailer named by all documents of the tractor; several trailers leave it to the employee.
    const trailer = group.trailers.size === 1 ? [...group.trailers.values()][0] : null;
    const existing = byPlate.get(key);
    if (existing) { tractors.push({ key, plate: group.plate, trailer, target: { type: "existing", transportId: existing.id } }); continue; }
    // The empty vehicle its documents are already bound to; otherwise the first empty one.
    const boundSlot = group.bound.size === 1 ? empty.find(truck => group.bound.has(truck.id)) : undefined;
    const slot = boundSlot ?? empty.find(truck => !claimed.has(truck.id));
    if (slot) {
      empty.splice(empty.indexOf(slot), 1); claimed.delete(slot.id);
      tractors.push({ key, plate: group.plate, trailer, target: { type: "fill", transportId: slot.id } });
      continue;
    }
    if (created >= MAX_NEW_VEHICLES) { for (const [id, value] of documentKey) if (value === key) documentKey.delete(id); continue; }
    created++;
    tractors.push({ key, plate: group.plate, trailer, target: { type: "create" } });
  }
  return { tractors, documentKey };
}
