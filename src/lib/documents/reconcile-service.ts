import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { currentCommoditySource } from "@/lib/document-extraction/commodity-evidence";
import { filedKind } from "@/lib/document-extraction/filed-kind";
import { PublicError, ruleViolationMessage } from "@/lib/errors/public-message";
import { selectAll } from "@/lib/supabase/select-all";
import { agreedDecisions, confirmationPlan, isInternalTable, isOutsideReconciliation, ownDecisions, reconcileRows, type ReconcileDecision, type ReconcileRow, type ReconcileSource } from "./reconcile";

// «Сверка поставки»: reading the shipment's documents and decisions, writing decisions and confirming the documents
// they complete. Everything runs with the employee's own session; the database checks every permission again.

type Doc = { title: string; original_filename: string | null; archived_at: string | null; status: string; current_version: number;
  type: { code: string; name_ru: string } | { code: string; name_ru: string }[] | null;
  versions: Array<{ id: string; is_current: boolean; version_number: number; mime_type: string | null }>;
  links: Array<{ entity_type: string; entity_id: string; removed_at: string | null }> };
type Row = { id: string; document_id: string; document_version_id: string; shipment_transport_id: string | null; source_kind: string; status: string;
  extracted_data: Record<string, unknown> | null; confirmed_data: Record<string, unknown> | null; document: Doc | Doc[] | null };
export type ReconcileDocument = { id: string; documentId: string; title: string; typeName: string; status: string; internal: boolean; sticker: boolean; current: boolean };
export type Reconciliation = {
  shipment: { id: string; number: string; locked: boolean; status: string };
  vehicles: { id: string; sequence_no: number; vehicle_plate: string | null }[];
  sources: ReconcileSource[]; documents: ReconcileDocument[]; decisions: ReconcileDecision[]; rows: ReconcileRow[];
};

const one = <T,>(value: T | T[] | null) => (Array.isArray(value) ? value[0] ?? null : value);

export async function loadReconciliation(supabase: SupabaseClient, shipmentId: string): Promise<Reconciliation | null> {
  const [{ data: shipment, error: shipmentError }, vehicles, extractions, decisions] = await Promise.all([
    supabase.from("shipments").select("id,shipment_number,is_locked,status").eq("id", shipmentId).maybeSingle(),
    supabase.from("shipment_transports").select("id,sequence_no,vehicle_plate,status").eq("shipment_id", shipmentId).neq("status", "cancelled").order("sequence_no").order("id"),
    selectAll<Row, unknown>((from, to) => supabase.from("shipment_source_extractions")
      .select("id,document_id,document_version_id,shipment_transport_id,source_kind,status,extracted_data,confirmed_data,document:documents(title,original_filename,archived_at,status,current_version,type:document_types(code,name_ru),versions:document_versions!document_versions_document_id_fkey(id,is_current,version_number,mime_type),links:document_links(entity_type,entity_id,removed_at))")
      .eq("shipment_id", shipmentId).neq("status", "superseded").order("id").range(from, to) as unknown as PromiseLike<{ data: Row[] | null; error: unknown }>),
    selectAll<{ transport_id: string | null; field: string; value: string; basis: Record<string, string>; auto: boolean; keep_each: boolean; decided_at: string }, unknown>((from, to) =>
      supabase.from("shipment_reconciliation_decisions").select("transport_id,field,value,basis,auto,keep_each,decided_at").eq("shipment_id", shipmentId).order("id").range(from, to)),
  ]);
  if (shipmentError || !shipment) return null;
  // A partial list would turn a disagreement into an agreement: refuse instead of comparing what happened to load.
  if (vehicles.error || extractions.error || decisions.error) throw new PublicError("Не удалось загрузить документы поставки полностью. Обновите страницу.");
  const activeVehicles = (vehicles.data ?? []) as Reconciliation["vehicles"];
  const transportIds = activeVehicles.map(vehicle => vehicle.id);
  const sources: ReconcileSource[] = [];
  const documents: ReconcileDocument[] = [];
  for (const row of extractions.data ?? []) {
    const document = one(row.document);
    const type = document ? one(document.type) : null;
    const version = document?.versions?.find(item => item.id === row.document_version_id);
    const current = currentCommoditySource(row, document, shipmentId, transportIds);
    const title = type?.name_ru ?? document?.title ?? "Документ";
    const kind = filedKind(row.source_kind, type?.code);
    const sticker = isOutsideReconciliation(type?.code);
    documents.push({ id: row.id, documentId: row.document_id, title: document?.title ?? title, typeName: title, status: row.status, current, sticker,
      internal: !sticker && isInternalTable({ status: row.status, kind, mimeType: version?.mime_type }) });
    // Stickers read before 16.12.2026 keep their rows; they are listed, never compared or confirmed by the reconciliation.
    if (current && !sticker) sources.push({ id: row.id, title, kind, transportId: row.shipment_transport_id, status: row.status,
      extracted: row.extracted_data ?? {}, confirmed: row.confirmed_data ?? {}, fileTitle: document?.title ?? document?.original_filename ?? "" });
  }
  // Two documents of one type («Инвойс», «Инвойс») are told apart by their file title.
  const repeated = new Set(sources.map(source => source.title).filter((title, index, all) => all.indexOf(title) !== index));
  for (const source of sources) if (repeated.has(source.title)) source.title = `${source.title} · ${documents.find(item => item.id === source.id)?.title ?? ""}`.trim();
  const saved: ReconcileDecision[] = (decisions.data ?? []).map(row => ({ transportId: row.transport_id, field: row.field, value: row.value, basis: row.basis ?? {}, auto: row.auto, keepEach: row.keep_each, decidedAt: row.decided_at }));
  return {
    shipment: { id: shipment.id, number: shipment.shipment_number, locked: Boolean(shipment.is_locked), status: shipment.status },
    vehicles: activeVehicles, sources, documents, decisions: saved, rows: reconcileRows(sources, saved, activeVehicles.length),
  };
}

export type ReconcileOutcome = { decided: number; confirmed: number; errors: string[] };

/**
 * Writes the decisions `choose` takes on the current rows, then confirms every document all of whose fields are now
 * accepted. The rows are computed from a fresh read, never from what the page showed.
 */
export async function applyReconciliation(supabase: SupabaseClient, shipmentId: string, choose: (rows: ReconcileRow[]) => ReconcileDecision[], canUpdate: boolean): Promise<ReconcileOutcome> {
  const before = await loadReconciliation(supabase, shipmentId);
  if (!before) throw new PublicError("Поставка недоступна.");
  // The database keeps values of up to 500 characters and the readings of up to 100 documents per decision.
  const decisions = choose(before.rows).filter(decision => decision.value.length <= 500)
    .map(decision => ({ ...decision, basis: Object.fromEntries(Object.entries(decision.basis).filter(([, reading]) => reading.length <= 500).slice(0, 100)) }));
  if (decisions.length) {
    for (let start = 0; start < decisions.length; start += 300) {
      const { error } = await supabase.rpc("decide_shipment_reconciliation", { p_shipment_id: shipmentId, p_decisions: decisions.slice(start, start + 300).map(decision => ({
        transport_id: decision.transportId, field: decision.field, value: decision.value, basis: decision.basis, auto: decision.auto, keep_each: Boolean(decision.keepEach) })) });
      if (error) throw new PublicError(ruleViolationMessage(error, "Не удалось сохранить решения сверки."));
    }
  }
  const after = decisions.length ? await loadReconciliation(supabase, shipmentId) : before;
  if (!after) throw new PublicError("Поставка недоступна.");
  const canApply = canUpdate && !after.shipment.locked && !["closed", "cancelled"].includes(after.shipment.status);
  const plan = confirmationPlan(after.sources, after.rows, { canApply, vehicleCount: after.vehicles.length });
  let confirmed = 0;
  const errors: string[] = [];
  for (const step of plan) {
    const { error } = await supabase.rpc("review_shipment_source_extraction", { p_extraction_id: step.extractionId, p_confirmed_data: step.data, p_apply_to_shipment: step.apply });
    if (error) {
      const title = after.sources.find(source => source.id === step.extractionId)?.title ?? "Документ";
      errors.push(`${title}: ${ruleViolationMessage(error, "не удалось подтвердить")}`);
    } else confirmed++;
  }
  return { decided: decisions.length, confirmed, errors };
}

/**
 * After recognition: accept what the documents agree on and confirm the documents this completes. Never breaks the
 * recognition itself — on any failure the reconciliation page offers the same step again.
 */
export async function acceptAgreedAfterRecognition(supabase: SupabaseClient, shipmentId: string, canUpdate: boolean): Promise<ReconcileOutcome | null> {
  try { return await applyReconciliation(supabase, shipmentId, agreedDecisions, canUpdate); }
  catch { console.error("[reconcile]", "auto_accept_failed"); return null; }
}

/** After «Всё верно» in a document. The document is already confirmed: on a failure its values stay on «Сверка поставки». */
export async function acceptOwnValues(supabase: SupabaseClient, shipmentId: string, extractionId: string, canUpdate: boolean): Promise<void> {
  try { await applyReconciliation(supabase, shipmentId, rows => ownDecisions(rows, extractionId), canUpdate); }
  catch { console.error("[reconcile]", "accept_own_failed"); }
}
