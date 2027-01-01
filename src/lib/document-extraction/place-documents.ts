import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { shipmentDriveGateway } from "@/lib/google/shipment-gateway";
import { selectAll } from "@/lib/supabase/select-all";
import { documentTrucks, emptyTruckFields, freightPayees, type DocumentTruck, type FreightOrder, type PlacedDocument, type TruckCard } from "./document-truck";

type Reading = { id: string; document_id: string; shipment_transport_id: string | null; status: string; source_kind: string;
  plate: string | null; trailer: string | null; plate_confidence: string | null; trailer_confidence: string | null; payee?: string | null; payee_confidence?: string | null; confirmed_data: Record<string, unknown> | null };
export type Placement = { shipmentId: string; trucks: TruckCard[]; documents: PlacedDocument[]; readings: Reading[]; removed: Set<string> };

const TRUCK_FIELDS = "id,sequence_no,vehicle_plate,trailer_plate,driver_name,driver_phone,driver_document,vehicle_make,trailer_make";
const one = <T,>(value: T | T[] | null | undefined) => Array.isArray(value) ? value[0] : value ?? undefined;
const text = (value: unknown) => typeof value === "string" && value.trim() ? value.trim() : null;

export async function activeTrucks(supabase: SupabaseClient, shipmentId: string): Promise<TruckCard[]> {
  const { data, error } = await supabase.from("shipment_transports").select(TRUCK_FIELDS).eq("shipment_id", shipmentId).neq("status", "cancelled").order("sequence_no");
  if (error) throw error;
  return (data ?? []) as TruckCard[];
}

/** Folders of the files loaded from Drive. An employee without access to the folder simply has no folders to go by. */
async function driveFolders(supabase: SupabaseClient, shipmentId: string): Promise<Map<string, string>> {
  try {
    const db = await shipmentDriveGateway(supabase);
    const { data, error } = await selectAll((from, to) => db.from("shipment_drive_files").select("file_id,path,imported_document_id").eq("shipment_id", shipmentId).not("imported_document_id", "is", null).order("file_id").range(from, to));
    return error ? new Map() : new Map((data ?? []).map(file => [file.imported_document_id as string, String(file.path)]));
  } catch { return new Map(); }
}

/** Everything that says whose truck a document is, for all documents of the shipment; null for a closed shipment. */
export async function loadPlacement(supabase: SupabaseClient, shipmentId: string): Promise<Placement | null> {
  const [{ data: shipment, error }, trucks, folders, readings] = await Promise.all([
    supabase.from("shipments").select("id,status,is_locked").eq("id", shipmentId).maybeSingle(),
    activeTrucks(supabase, shipmentId),
    driveFolders(supabase, shipmentId),
    selectAll<Reading, unknown>((from, to) => supabase.from("shipment_source_extractions")
      .select("id,document_id,shipment_transport_id,status,source_kind,confirmed_data,plate:extracted_data->>vehicle_plate,trailer:extracted_data->>trailer_plate,plate_confidence:field_evidence->vehicle_plate->>confidence,trailer_confidence:field_evidence->trailer_plate->>confidence,payee:extracted_data->>freight_payee,payee_confidence:field_evidence->freight_payee->>confidence")
      .eq("shipment_id", shipmentId).neq("status", "superseded").order("id").range(from, to) as unknown as PromiseLike<{ data: Reading[] | null; error: unknown }>),
  ]);
  if (error || readings.error || !shipment || shipment.is_locked || ["closed", "cancelled"].includes(shipment.status as string)) return null;

  const truckIds = trucks.map(truck => truck.id);
  const readingIds = (readings.data ?? []).filter(row => !row.shipment_transport_id).map(row => row.id);
  const [onShipment, onTrucks, unbound] = await Promise.all([
    selectAll((from, to) => supabase.from("document_links").select("id,document_id,document:documents(archived_at,status,type:document_types(code))").eq("entity_type", "shipment").eq("entity_id", shipmentId).is("removed_at", null).order("id").range(from, to)),
    truckIds.length ? selectAll((from, to) => supabase.from("document_links").select("id,document_id,entity_id,removed_at").eq("entity_type", "shipment_transport").in("entity_id", truckIds).order("id").range(from, to)) : { data: [], error: null },
    readingIds.length ? selectAll((from, to) => supabase.from("shipment_source_context_history").select("id,extraction_id").in("extraction_id", readingIds).is("new_transport_id", null).order("id").range(from, to)) : { data: [], error: null },
  ]);
  if (onShipment.error || onTrucks.error || unbound.error) return null;
  const byDocument = new Map((readings.data ?? []).map(row => [row.document_id, row]));
  const leftToShipment = new Set((unbound.data ?? []).map(row => row.extraction_id as string));
  const active = (onTrucks.data ?? []).filter(link => !link.removed_at);
  const removed = new Set((onTrucks.data ?? []).filter(link => link.removed_at).map(link => link.document_id as string));

  const documents: PlacedDocument[] = [];
  for (const link of onShipment.data ?? []) {
    const document = one(link.document as unknown as { archived_at: string | null; status: string; type: { code: string } | { code: string }[] | null } | null);
    if (!document || document.archived_at || document.status === "rejected") continue;
    const id = link.document_id as string, reading = byDocument.get(id);
    documents.push({ documentId: id, type: one(document.type)?.code ?? "other", readingTruck: reading?.shipment_transport_id ?? null,
      linkedTrucks: active.filter(item => item.document_id === id).map(item => item.entity_id as string),
      keep: removed.has(id) || Boolean(reading && leftToShipment.has(reading.id)), ...readPlates(reading), path: folders.get(id) ?? null });
  }
  return { shipmentId, trucks, documents, readings: readings.data ?? [], removed };
}

function readPlates(reading: Reading | undefined): Pick<PlacedDocument, "plate" | "trailer" | "confidence"> {
  if (!reading) return { plate: null, trailer: null, confidence: null };
  if (reading.status === "confirmed") {
    return { plate: text(reading.confirmed_data?.vehicle_plate) ?? text(reading.plate), trailer: text(reading.confirmed_data?.trailer_plate) ?? text(reading.trailer), confidence: null };
  }
  const plate = text(reading.plate), score = Number((plate ? reading.plate_confidence : reading.trailer_confidence) ?? NaN);
  return { plate, trailer: text(reading.trailer), confidence: Number.isFinite(score) ? score : null };
}

/**
 * Writes the trucks found: the reading is bound with the reason in its history, as an employee would do it, and the
 * document is linked to the truck, so it counts in the truck's set of documents. A document confirmed before its truck
 * was known fills the empty fields of the truck's card, once, when it is linked: a field an employee clears later stays
 * empty. Every step goes under the rights of the employee, and a refusal leaves that document as it was. Returns the
 * number of documents that got a truck.
 */
export async function bindToTrucks(supabase: SupabaseClient, placement: Placement, placed: ReadonlyMap<string, DocumentTruck>): Promise<number> {
  if (!placed.size) return 0;
  const { data: rows, error } = await selectAll((from, to) => supabase.from("shipment_source_extractions").select("id,document_id,status,source_kind,confirmed_data")
    .eq("shipment_id", placement.shipmentId).in("status", ["extracted", "needs_review", "failed", "confirmed"]).is("shipment_transport_id", null).order("id").range(from, to));
  if (error) return 0;
  const bound = new Set<string>();
  for (const row of rows ?? []) {
    const truck = placed.get(row.document_id as string);
    if (!truck || row.status === "confirmed") continue;
    const { error: bindError } = await supabase.rpc("assign_source_extraction_transport", { p_extraction_id: row.id, p_transport_id: truck.transportId, p_reason: truck.reason });
    if (!bindError) bound.add(row.document_id as string);
  }
  const late = new Map<string, { kind: string; values: Record<string, unknown> }[]>();
  for (const document of placement.documents) {
    const truck = placed.get(document.documentId);
    if (!truck || document.linkedTrucks.length || placement.removed.has(document.documentId)) continue;
    const { error: linkError } = await supabase.from("document_links").insert({ document_id: document.documentId, entity_type: "shipment_transport", entity_id: truck.transportId, link_role: "related" });
    if (linkError) continue;
    bound.add(document.documentId);
    const confirmed = rows?.find(row => row.document_id === document.documentId && row.status === "confirmed");
    if (confirmed) late.set(truck.transportId, [...late.get(truck.transportId) ?? [], { kind: confirmed.source_kind as string, values: (confirmed.confirmed_data ?? {}) as Record<string, unknown> }]);
  }
  for (const [transportId, documents] of late) {
    const truck = placement.trucks.find(item => item.id === transportId);
    const changes = truck ? emptyTruckFields(truck, documents) : {};
    if (!Object.keys(changes).length) continue;
    // The documents are linked either way; the fields stay empty for the employee to type in.
    const { error: fillError } = await supabase.rpc("update_shipment_transport", { p_transport_id: transportId, p_changes: changes });
    if (fillError) console.error("[place-documents]", "truck fields not filled");
  }
  return bound.size;
}

/** What this run has just read, by document: a confirmed reading keeps its stored data, so a new one is known only here. */
export type FreshReading = { kind: string; payee: string | null; confidence: number | null };

/**
 * «Кому платим» of the trucks from their transport orders (freightPayees). A name an employee confirmed in the order wins
 * over a new reading of it. Returns the number of trucks filled; nothing happens while the database has no such field
 * (202701010100) or the employee may not change shipments.
 */
export async function fillFreightPayees(supabase: SupabaseClient, placement: Placement, placed: ReadonlyMap<string, DocumentTruck>, fresh: ReadonlyMap<string, FreshReading> = new Map()): Promise<number> {
  const active = new Set(placement.trucks.map(truck => truck.id));
  const orders: FreightOrder[] = placement.documents.flatMap(document => {
    const stored = placement.readings.find(row => row.document_id === document.documentId), now = fresh.get(document.documentId);
    if (document.type !== "transport_order" && (now?.kind ?? stored?.source_kind) !== "transport_order") return [];
    const linked = document.linkedTrucks.filter(id => active.has(id)), own = placed.get(document.documentId)?.transportId;
    const trucks = linked.length > 1 ? linked : own ? [own] : active.size === 1 ? [...active] : [];
    const checked = stored?.status === "confirmed" ? text(stored.confirmed_data?.freight_payee) : null;
    const score = Number(stored?.payee_confidence ?? NaN);
    return [{ trucks, payee: checked ?? (now ? now.payee : text(stored?.payee)), confidence: checked ? null : now ? now.confidence : Number.isFinite(score) ? score : null }];
  });
  if (!orders.some(order => order.payee && order.trucks.length)) return 0;
  const { data, error } = await supabase.from("shipment_transports").select("id,freight_payee").eq("shipment_id", placement.shipmentId).neq("status", "cancelled");
  if (error) return 0;
  let filled = 0;
  for (const [transportId, payee] of freightPayees((data ?? []) as { id: string; freight_payee: string | null }[], orders)) {
    const { error: fillError } = await supabase.rpc("update_shipment_transport", { p_transport_id: transportId, p_changes: { freight_payee: payee } });
    if (fillError) console.error("[place-documents]", "freight payee not filled");
    else filled++;
  }
  return filled;
}

/**
 * The same without reading anything: after a truck is added or changed, and before a document is confirmed (`corrected`
 * is what the employee is confirming, with a plate put right). Never breaks the step it accompanies.
 */
export async function placeDocuments(supabase: SupabaseClient, shipmentId: string, corrected?: { extractionId: string; values: Record<string, unknown> }): Promise<number> {
  try {
    const placement = await loadPlacement(supabase, shipmentId);
    if (!placement) return 0;
    const reading = corrected && placement.readings.find(row => row.id === corrected.extractionId);
    if (corrected && (!reading || reading.shipment_transport_id)) return 0;
    const documents = placement.documents.map(document => document.documentId === reading?.document_id
      ? { ...document, plate: text(corrected?.values.vehicle_plate) ?? document.plate, trailer: text(corrected?.values.trailer_plate) ?? document.trailer, confidence: null } : document);
    const placed = documentTrucks(documents, placement.trucks);
    const bound = await bindToTrucks(supabase, { ...placement, documents }, placed);
    // A document that is being confirmed writes its own values right after this.
    if (!corrected) await fillFreightPayees(supabase, placement, placed).catch(() => 0);
    return bound;
  } catch { console.error("[place-documents]", "failed"); return 0; }
}

/**
 * The employee put a document to another truck, or to the whole shipment (`transportId` null): its link follows, or the
 * truck Nexus chose would still count it as its own. A document of several trucks stays as the employee linked it.
 */
export async function moveTruckLink(supabase: SupabaseClient, move: { shipmentId: string; extractionId: string; transportId: string | null; userId: string }): Promise<void> {
  const { data: reading } = await supabase.from("shipment_source_extractions").select("document_id").eq("id", move.extractionId).eq("shipment_id", move.shipmentId).maybeSingle();
  const { data: trucks } = await supabase.from("shipment_transports").select("id").eq("shipment_id", move.shipmentId);
  if (!reading || !trucks?.length) return;
  const { data: links, error } = await supabase.from("document_links").select("id,entity_id").eq("document_id", reading.document_id).eq("entity_type", "shipment_transport")
    .in("entity_id", trucks.map(truck => truck.id as string)).is("removed_at", null).limit(2);
  if (error || links.length > 1 || (links[0]?.entity_id ?? null) === move.transportId) return;
  if (links.length) {
    const { data: removed, error: removeError } = await supabase.from("document_links").update({ removed_at: new Date().toISOString(), removed_by: move.userId }).eq("id", links[0].id).is("removed_at", null).select("id");
    if (removeError || !removed.length) return;
  }
  if (!move.transportId) return;
  const { error: linkError } = await supabase.from("document_links").insert({ document_id: reading.document_id, entity_type: "shipment_transport", entity_id: move.transportId, link_role: "related" });
  if (linkError) console.error("[place-documents]", "truck link not moved");
}
