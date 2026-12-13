import "server-only";
import { createHash } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { DOCUMENT_BUCKET } from "@/lib/documents/files";
import { loadOcrConfig } from "@/lib/ocr/config";
import { OcrPermissionError, permissionMessage, persistOcrOutcome, recognizeDocument, type OcrDocument, type PipelineDeps, type PreparedOcr } from "@/lib/ocr/pipeline";
import { createOcrProvider } from "@/lib/ocr/providers";
import { NeedsOcrError } from "@/lib/ocr/types";
import { conflictsAcrossDocuments, detectShipmentSourceKind, extractShipmentFields, extractionNeedsReview, EXTRACTION_VERSION, recognizedFieldCount, storedExtractionData } from "./rules";
import { extractDocumentText } from "./text";
import { comparisonTransport } from "./comparison-scope";
import { cardValues } from "./card-fields";

const one = <T,>(value: T | T[] | null | undefined) => Array.isArray(value) ? value[0] : value ?? undefined;

function sourceKind(code: string) {
  if (code === "cmr" || code === "ttn") return "waybill";
  if (code === "packing_list") return "specification";
  if (["invoice", "specification", "waybill", "transport_order", "vehicle_document", "driver_document"].includes(code)) return code;
  if (["supplier_contract", "customer_contract"].includes(code)) return "contract";
  return "other";
}

export type ShipmentExtractionSummary = {
  ready: number; review: number; failed: number; total: number;
  /** OCR jobs another request is still running. */
  processing: number;
  /** Scans that did not fit this run's limits and wait for the next run. */
  deferred: number;
  /** Scans whose stored OCR result was reused without calling the provider. */
  reused: number;
  /** Fields written into empty document cards (autofill_document_card). */
  autofilled?: number;
};

type Prepared = { documentId: string; versionId: string; sourceKind: string; result: ReturnType<typeof extractShipmentFields>; error: string | null };
type Scan = OcrDocument & { code: string };

// Before 202612090200 is applied the table does not exist: nothing is split yet.
const TABLE_MISSING = new Set(["42P01", "PGRST205"]);

export async function extractShipmentSources(
  supabase: SupabaseClient,
  shipmentId: string,
  options: { documentId?: string; force?: boolean; customsRevision?: { extractionId: string; versionId: string; updatedAt: string; requestId: string; reason: string } } = {},
): Promise<ShipmentExtractionSummary> {
  const { data: transports, error: transportError, count: transportCount } = await supabase.from("shipment_transports").select("id", { count: "exact" }).eq("shipment_id", shipmentId).neq("status", "cancelled");
  if (transportError || transportCount !== transports?.length) throw new Error("Не удалось прочитать полный список автомобилей");
  const transportIds = (transports ?? []).map(row => row.id as string);
  const linkFilter = transportIds.length
    ? `and(entity_type.eq.shipment,entity_id.eq.${shipmentId}),and(entity_type.eq.shipment_transport,entity_id.in.(${transportIds.join(",")}))`
    : `and(entity_type.eq.shipment,entity_id.eq.${shipmentId})`;
  const { data: links, error: linkError, count: linkCount } = await supabase.from("document_links").select("document_id,entity_type,entity_id", { count: "exact" }).is("removed_at", null).or(linkFilter);
  if (linkError || linkCount !== links?.length) throw new Error("Не удалось прочитать полный список связей документов");
  const documentIds = [...new Set((links ?? []).map(row => row.document_id as string))].filter(id => !options.documentId || id === options.documentId);
  if (!documentIds.length) throw new Error("Сначала загрузите исходные документы поставки");

  const [{ data: documents, error: documentsError, count: documentCount }, { data: generated, error: generatedError, count: generatedCount }] = await Promise.all([
    supabase
      .from("documents")
      .select("id,title,archived_at,status,current_version,type:document_types(code),versions:document_versions!document_versions_document_id_fkey(id,storage_path,mime_type,is_current,version_number)", { count: "exact" })
      .in("id", documentIds),
    supabase.from("document_generations").select("document_id", { count: "exact" }).in("document_id", documentIds),
  ]);
  if (documentsError || generatedError || documentCount !== documents?.length || generatedCount !== generated?.length || documents.length !== documentIds.length) throw new Error("Не удалось прочитать полный список исходных документов");
  const generatedIds = new Set((generated ?? []).map(row => row.document_id as string));
  // A scan split into its documents (202612090200) is read through its parts; a new version of it is read again.
  const { data: splits, error: splitsError, count: splitsCount } = await supabase.from("document_splits").select("source_document_id,source_version_id", { count: "exact" }).in("source_document_id", documentIds);
  if (splitsError ? !TABLE_MISSING.has(splitsError.code ?? "") : splitsCount !== splits?.length) throw new Error("Не удалось прочитать полный список разделённых файлов");
  const splitVersions = new Set((splits ?? []).map(row => row.source_version_id as string));
  const isSplit = (document: { versions: unknown }) => (document.versions as Array<{ id: string; is_current: boolean }> | null)?.some(item => item.is_current && splitVersions.has(item.id)) ?? false;
  const sourceDocuments = (documents ?? []).filter(document => !document.archived_at && document.status !== "rejected" && !generatedIds.has(document.id) && !isSplit(document));
  if (!sourceDocuments.length) throw new Error("В поставке нет исходных документов для распознавания");
  const { data: contexts, error: contextError, count: contextCount } = await supabase.from("shipment_source_extractions")
    .select("document_id,document_version_id,shipment_transport_id", { count: "exact" }).eq("shipment_id", shipmentId).neq("status", "superseded").in("document_id", documentIds);
  if (contextError || contextCount !== contexts?.length) throw new Error("Не удалось прочитать полный список контекстов документов");
  const transportFor = (documentId: string, versionId: string) => comparisonTransport(
    contexts.find(row => row.document_id === documentId && row.document_version_id === versionId),
    (links ?? []).filter(link => link.document_id === documentId && link.entity_type === "shipment_transport").map(link => link.entity_id as string), transportIds,
  );

  // Phase 1: read every document. Text documents are recognised here; scans and photos are queued for OCR.
  const prepared: Prepared[] = [];
  const scans: Scan[] = [];
  for (const document of sourceDocuments) {
    const currentVersions = (document.versions as Array<{ id: string; storage_path: string; mime_type: string; is_current: boolean; version_number: number }> | null)?.filter(item => item.is_current) ?? [];
    const version = currentVersions.length === 1 && currentVersions[0].version_number === document.current_version ? currentVersions[0] : null;
    const code = one(document.type as { code: string } | Array<{ code: string }> | null)?.code ?? "other";
    if (!version) {
      prepared.push({ documentId: document.id, versionId: "", sourceKind: sourceKind(code), result: { data: {}, evidence: {}, conflicts: [] }, error: "У документа нет текущей версии" });
      continue;
    }
    try {
      const { data: file, error: downloadError } = await supabase.storage.from(DOCUMENT_BUCKET).download(version.storage_path);
      if (downloadError || !file) throw new Error(downloadError?.message || "Файл не найден");
      const bytes = new Uint8Array(await file.arrayBuffer());
      try {
        const rawText = await extractDocumentText(bytes, version.mime_type);
        const result = extractShipmentFields(rawText, { hintedKind: sourceKind(code) });
        prepared.push({ documentId: document.id, versionId: version.id, sourceKind: detectShipmentSourceKind(rawText, sourceKind(code)), result, error: recognizedFieldCount(result.data) ? null : "Реквизиты не распознаны автоматически" });
      } catch (error) {
        if (!(error instanceof NeedsOcrError)) throw error;
        scans.push({ shipmentId, documentId: document.id, versionId: version.id, hintedKind: sourceKind(code), bytes, code });
      }
    } catch {
      // Provider/Storage/parser errors can contain document text, paths, tokens or SQL.
      prepared.push({ documentId: document.id, versionId: version.id, sourceKind: sourceKind(code), result: { data: {}, evidence: {}, conflicts: [] }, error: "Не удалось прочитать файл. Проверьте доступ и формат, затем повторите чтение." });
    }
  }

  // Phase 2: OCR. Nothing leaves the server unless a provider is configured; the pipeline validates the
  // file first and claims an idempotent job in the database before the provider is called.
  if (options.customsRevision) {
    const item = prepared[0];
    const revision = options.customsRevision;
    if (!options.documentId || scans.length || prepared.length !== 1 || item.error || item.versionId !== revision.versionId || !item.result.data.customs_record) {
      throw new Error("Новую редакцию текстовой декларации прочитать не удалось. Сохранённые подтверждения не изменены");
    }
    const { error } = await supabase.rpc("revise_shipment_customs_evidence", {
      p_shipment_id: shipmentId, p_extraction_id: revision.extractionId, p_document_version_id: revision.versionId,
      p_expected_updated_at: revision.updatedAt, p_request_id: revision.requestId,
      p_record: item.result.data.customs_record, p_reason: revision.reason,
    });
    if (error) throw error;
    return { ready: 0, review: 1, failed: 0, total: 1, processing: 0, deferred: 0, reused: 0 };
  }
  const config = loadOcrConfig();
  const deps: PipelineDeps = {
    db: supabase, provider: createOcrProvider(config), limits: config.limits, now: Date.now,
    sha256: async bytes => createHash("sha256").update(bytes).digest("hex"),
  };
  const budgetEnd = Date.now() + config.limits.runBudgetMs;
  const outcomes: Array<{ scan: Scan; outcome: PreparedOcr }> = [];
  let sent = 0, deferred = 0;
  for (const scan of scans) {
    if (deps.provider && (sent >= config.limits.maxDocumentsPerRun || Date.now() > budgetEnd)) { deferred++; continue; }
    try {
      const outcome = await recognizeDocument(deps, scan, { force: options.force });
      if (outcome.state === "recognized" || outcome.state === "failed") sent++;
      outcomes.push({ scan, outcome });
    } catch (error) {
      outcomes.push({ scan, outcome: { state: "rejected", message: error instanceof OcrPermissionError ? permissionMessage : "Не удалось начать распознавание документа" } });
    }
  }

  // Phase 3: disagreements between documents (text and OCR alike), then write everything.
  const successful = [
    ...prepared.filter(item => !item.error).map(item => ({ documentId: item.documentId, transportId: transportFor(item.documentId, item.versionId), result: item.result })),
    ...outcomes.flatMap(({ scan, outcome }) => outcome.state === "recognized" && outcome.proposal.status !== "failed" ? [{ documentId: scan.documentId, transportId: transportFor(scan.documentId, scan.versionId), result: outcome.proposal.result }] : []),
  ];
  const commonConflicts = conflictsAcrossDocuments(successful);
  const summary: ShipmentExtractionSummary = { ready: 0, review: 0, failed: 0, total: prepared.length + scans.length, processing: 0, deferred, reused: 0 };

  for (const item of prepared) {
    if (!item.versionId) { summary.failed++; continue; }
    const conflicts = commonConflicts.filter(conflict => conflict.documents?.includes(item.documentId));
    const status = item.error ? "failed" : conflicts.length || extractionNeedsReview(item.result.data) ? "needs_review" : "extracted";
    const { data: extractionId, error } = await supabase.rpc("upsert_shipment_source_extraction", {
      p_shipment_id: shipmentId, p_document_id: item.documentId, p_document_version_id: item.versionId,
      p_source_kind: item.sourceKind, p_status: status, p_extracted_data: storedExtractionData(item.result),
      p_field_evidence: item.result.evidence, p_conflicts: conflicts, p_error_message: item.error,
      p_extractor_version: EXTRACTION_VERSION,
    });
    if (error || !extractionId) { summary.failed++; continue; }
    // The RPC preserves manual confirmations and may retain an active OCR lease.
    // Report the stored outcome, not the proposal we just parsed.
    const { data: stored, error: storedError } = await supabase.from("shipment_source_extractions")
      .select("status").eq("id", extractionId).single();
    if (storedError || !stored) summary.failed++;
    else if (stored.status === "confirmed") summary.reused++;
    else if (stored.status === "pending") summary.processing++;
    else if (stored.status === "extracted") summary.ready++;
    else if (stored.status === "needs_review") summary.review++;
    else summary.failed++;
  }

  for (const { scan, outcome } of outcomes) {
    if (outcome.state === "reused") { summary.reused++; continue; }
    if (outcome.state === "busy") { summary.processing++; continue; }
    if (outcome.state === "exhausted") { summary.failed++; continue; }
    if (outcome.state === "rejected") {
      // Rejected before anything was sent: record why, so the employee sees a clear "not read" state.
      const { error } = await supabase.rpc("upsert_shipment_source_extraction", {
        p_shipment_id: shipmentId, p_document_id: scan.documentId, p_document_version_id: scan.versionId,
        p_source_kind: scan.hintedKind, p_status: "failed", p_extracted_data: {}, p_field_evidence: {}, p_conflicts: [],
        p_error_message: outcome.message, p_extractor_version: "ocr-precheck",
      });
      void error;
      summary.failed++;
      continue;
    }
    const conflicts = outcome.state === "recognized" ? commonConflicts.filter(conflict => conflict.documents?.includes(scan.documentId)) : [];
    const stored = await persistOcrOutcome(deps, outcome, conflicts);
    if (stored.status === "extracted") summary.ready++;
    else if (stored.status === "needs_review") summary.review++;
    else summary.failed++;
  }
  summary.autofilled = await autofillCards(supabase, shipmentId, sourceDocuments).catch(() => 0);
  return summary;
}

// The card of each read document gets its number, date, validity, amount and language — only into empty fields, with
// a «проверьте» mark (202612130100). A failure here never fails the reading: the employee fills the card by hand.
async function autofillCards(supabase: SupabaseClient, shipmentId: string, documents: Array<{ id: string; type: unknown }>) {
  const codes = new Map(documents.map(document => [document.id, one(document.type as { code: string } | Array<{ code: string }> | null)?.code ?? "other"]));
  const { data: rows, error } = await supabase.from("shipment_source_extractions")
    .select("document_id,document_version_id,extracted_data,confirmed_data").eq("shipment_id", shipmentId)
    .not("status", "in", "(superseded,pending)").in("document_id", [...codes.keys()]);
  if (error) return 0;
  let filled = 0;
  for (const row of rows ?? []) {
    const data = { ...(row.extracted_data as Record<string, unknown> | null ?? {}), ...(row.confirmed_data as Record<string, unknown> | null ?? {}) };
    const values = cardValues(data, codes.get(row.document_id as string) ?? "other");
    if (!Object.keys(values).length) continue;
    const { data: fields, error: fillError } = await supabase.rpc("autofill_document_card", { p_document_id: row.document_id, p_version_id: row.document_version_id, p_values: values });
    if (!fillError && Array.isArray(fields)) filled += fields.length;
  }
  return filled;
}
