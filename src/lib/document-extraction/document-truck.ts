// Which truck of the shipment a document belongs to (owner request 01.01.2027: «определять машину по папке на Диске или
// по госномеру в документе»). What is already settled stays: the truck of the reading, then the truck the document is
// linked to. Otherwise the plate named in the document decides, then the Drive folder the file came from («1 машина …»).
// A driver's passport names no plate, and files loaded before the trucks were added had nothing to be linked to: both
// stayed «вся поставка», and the driver never reached the truck's card. Pure: no database here.
import { transportFolder } from "../google/document-classify.ts";
import { MIN_PLATE_CONFIDENCE, plateKey, plausiblePlate, type ActiveTruck } from "./vehicle-plan.ts";

export type PlacedDocument = {
  documentId: string;
  /** Code of the document type. */
  type: string;
  /** The truck its reading is bound to. */
  readingTruck: string | null;
  linkedTrucks: string[];
  /** An employee said «вся поставка» or took the document off a truck: only an employee changes that. */
  keep: boolean;
  plate: string | null;
  trailer: string | null;
  /** Confidence of the plates; null when an employee confirmed them. */
  confidence: number | null;
  /** Path of its file in the shipment's Drive folder. */
  path: string | null;
};
export type DocumentTruck = { transportId: string; by: "reading" | "link" | "plate" | "folder"; reason: string };

/** Filed with one truck, they still concern the whole shipment. */
const SHARED_TYPES = new Set(["supplier_contract", "customer_contract", "contract", "sticker_layout", "conformity_declaration"]);

function truckByPlate(document: PlacedDocument, trucks: readonly ActiveTruck[]): { truck: ActiveTruck; plate: string } | null {
  if (document.confidence !== null && document.confidence < MIN_PLATE_CONFIDENCE) return null;
  const only = (plate: string | null, of: (truck: ActiveTruck) => string | null) => {
    if (!plausiblePlate(plate)) return null;
    const found = trucks.filter(truck => plateKey(of(truck)) === plateKey(plate));
    return found.length === 1 ? { truck: found[0], plate: String(plate).trim() } : null;
  };
  return only(document.plate, truck => truck.vehicle_plate) ?? only(document.plate, truck => truck.trailer_plate)
    // A tractor no truck has: its trailer alone does not say whose the document is.
    ?? (plausiblePlate(document.plate) ? null : only(document.trailer, truck => truck.trailer_plate));
}

/**
 * The truck of each numbered folder. The documents inside say it first: a CMR with the plate of truck №2 makes «1 машина»
 * the folder of truck №2. A folder whose documents name no truck is the truck with its number, unless another folder is.
 * Documents of one folder that name different trucks leave the folder to the employee.
 */
export function folderTrucks(documents: readonly { path: string | null; plateTruck: string | null; knownTruck: string | null }[], trucks: readonly { id: string; sequence_no: number }[]): Map<number, string> {
  const plates = new Map<number, Set<string>>(), known = new Map<number, Set<string>>();
  for (const document of documents) {
    const number = document.path ? transportFolder(document.path)?.number : undefined;
    if (!number) continue;
    if (!known.has(number)) { plates.set(number, new Set()); known.set(number, new Set()); }
    if (document.plateTruck) plates.get(number)?.add(document.plateTruck);
    if (document.knownTruck) known.get(number)?.add(document.knownTruck);
  }
  const result = new Map<number, string>();
  const unnamed: number[] = [];
  for (const [number, all] of known) {
    const named = plates.get(number)?.size ? plates.get(number) as Set<string> : all;
    if (named.size === 1) result.set(number, [...named][0]);
    else if (!named.size) unnamed.push(number);
  }
  const taken = new Set(result.values());
  for (const number of unnamed) {
    const truck = trucks.find(item => item.sequence_no === number);
    if (truck && !taken.has(truck.id)) result.set(number, truck.id);
  }
  return result;
}

export function documentTrucks(documents: readonly PlacedDocument[], trucks: readonly ActiveTruck[]): Map<string, DocumentTruck> {
  const byId = new Map(trucks.map(truck => [truck.id, truck]));
  const facts = documents.map(document => {
    const linked = [...new Set(document.linkedTrucks.filter(id => byId.has(id)))];
    const reading = document.readingTruck && byId.has(document.readingTruck) ? document.readingTruck : null;
    return { document, reading, linked, plate: truckByPlate(document, trucks) };
  });
  const folders = folderTrucks(facts.map(fact => ({ path: fact.document.path, plateTruck: fact.plate?.truck.id ?? null,
    knownTruck: fact.reading ?? (fact.linked.length === 1 ? fact.linked[0] : null) })), trucks);

  const result = new Map<string, DocumentTruck>();
  const put = (documentId: string, truck: ActiveTruck | undefined, by: DocumentTruck["by"], why: (number: number) => string) => {
    if (truck) result.set(documentId, { transportId: truck.id, by, reason: `Nexus: ${why(truck.sequence_no)}`.slice(0, 500) });
  };
  for (const { document, reading, linked, plate } of facts) {
    if (reading) { put(document.documentId, byId.get(reading), "reading", number => `документ прочитан как документ автомобиля №${number}`); continue; }
    // Linked to several trucks, or left to the whole shipment by an employee.
    if (document.keep || linked.length > 1) continue;
    if (linked.length === 1) { put(document.documentId, byId.get(linked[0]), "link", number => `документ связан с автомобилем №${number}`); continue; }
    if (plate) { put(document.documentId, plate.truck, "plate", number => `госномер ${plate.plate} в документе совпадает с автомобилем №${number}`); continue; }
    const folder = document.path && !SHARED_TYPES.has(document.type) ? transportFolder(document.path) : null;
    const truckId = folder && folders.get(folder.number);
    if (folder && truckId) put(document.documentId, byId.get(truckId), "folder", number => `файл лежит в папке «${folder.folder}», это автомобиль №${number}`);
  }
  return result;
}

/** A transport order: its trucks, and the company it is signed with; `confidence` is null when an employee confirmed it. */
export type FreightOrder = { trucks: readonly string[]; payee: string | null; confidence: number | null };

/**
 * Who is paid for each truck, by its transport orders (owner request 01.01.2027). Only an empty field is filled: what an
 * employee wrote stays. Orders that name different companies leave the truck to the employee, as does a name that is
 * hard to read.
 */
export function freightPayees(trucks: readonly { id: string; freight_payee: string | null }[], orders: readonly FreightOrder[]): Map<string, string> {
  const result = new Map<string, string>();
  for (const truck of trucks) {
    if (truck.freight_payee?.trim()) continue;
    const names = new Map<string, string>();
    for (const order of orders) {
      const name = order.payee?.trim();
      if (!name || !order.trucks.includes(truck.id) || (order.confidence !== null && order.confidence < MIN_PLATE_CONFIDENCE)) continue;
      const key = name.toLowerCase().replace(/[^\p{L}\d]/gu, "");
      if (!names.has(key)) names.set(key, name);
    }
    if (names.size === 1) result.set(truck.id, [...names.values()][0]);
  }
  return result;
}

export type TruckCard = ActiveTruck & { driver_name: string | null; driver_phone: string | null; driver_document: string | null; vehicle_make: string | null; trailer_make: string | null };
const DRIVER_KINDS = new Set(["driver_document", "waybill", "transport_order"]);

/**
 * What confirmed documents add to the empty fields of their truck's card: they were confirmed while nobody knew the
 * truck, so their driver and makes were written nowhere. A make is taken only with the plate of that very truck; two
 * documents that disagree leave the field empty.
 */
export function emptyTruckFields(truck: TruckCard, documents: readonly { kind: string; values: Record<string, unknown> }[]): Record<string, string> {
  const found = new Map<string, Map<string, string>>();
  const offer = (field: "driver_name" | "driver_phone" | "driver_document" | "vehicle_make" | "trailer_make", value: unknown) => {
    const text = typeof value === "string" ? value.trim() : "";
    if (!text || truck[field]?.trim()) return;
    const values = found.get(field) ?? new Map<string, string>();
    values.set(text.toLowerCase().replace(/\s+/gu, " "), text);
    found.set(field, values);
  };
  for (const { kind, values } of documents) {
    if (DRIVER_KINDS.has(kind)) { offer("driver_name", values.driver_name); offer("driver_phone", values.driver_phone); offer("driver_document", values.driver_document); }
    if (plausiblePlate(values.vehicle_plate) && plateKey(values.vehicle_plate) === plateKey(truck.vehicle_plate)) offer("vehicle_make", values.vehicle_make);
    if (plausiblePlate(values.trailer_plate) && plateKey(values.trailer_plate) === plateKey(truck.trailer_plate)) offer("trailer_make", values.trailer_make);
  }
  return Object.fromEntries([...found].filter(([, values]) => values.size === 1).map(([field, values]) => [field, [...values.values()][0]]));
}
