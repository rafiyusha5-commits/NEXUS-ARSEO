import Link from "next/link";
import { requireUser } from "@/lib/auth/access";
import { loadPermissions } from "@/lib/permissions";
import { applicableRequirements, type DocumentRequirement } from "@/lib/documents/rules";
import { loadShipmentDocumentCheck } from "@/lib/document-check/load";
import { parseDocumentCheck, summarizeFindings } from "@/lib/document-check/rules";
import { shipmentDriveGateway } from "@/lib/google/shipment-gateway";
import { isOrderWorkbook } from "@/lib/shipments/order-workbook";
import { supportedSource, tooLarge } from "@/lib/google/folder-reconciliation";
import { kitRows, todoCards, type KitDocument, type KitRequirement } from "@/lib/documents/overview";
import { isInternalTable, isOutsideReconciliation } from "@/lib/documents/reconcile";
import { TabFold, type TabFoldState } from "./tab-fold";

// The top of the «Документы» tab (2026-11-23): what to do now and the document set by stage. Display only — every
// action stays in the blocks below; the cards only count and link to them. Since 16.12.2026 «what to do» is one line of
// short links and the set is a folded block (owner request: a compact tab).
export async function ShipmentDocumentsOverview({ shipmentId, kitFold }: { shipmentId: string; kitFold?: TabFoldState }) {
  // The render's own client (requireUser is memoized per render): permissions the page already asked for are
  // answered without another round trip (src/lib/permissions.ts).
  const { supabase } = await requireUser();
  const permissions = await loadPermissions(supabase, ["documents.view", "shipments.view", "documents.drive.view"] as const);
  if (!permissions["documents.view"] || !permissions["shipments.view"]) return null;

  const [{ data: shipment }, { data: transports }, sources, check] = await Promise.all([
    supabase.from("shipments").select("type,process_template_id,route_id,leading_stage:shipment_stages!shipments_leading_stage_id_fkey(sequence_order)").eq("id", shipmentId).maybeSingle(),
    supabase.from("shipment_transports").select("id").eq("shipment_id", shipmentId),
    supabase.from("shipment_source_extractions").select("status,reviewed_at,source_kind,version:document_versions!shipment_source_extractions_document_version_id_fkey(mime_type),document:documents(type:document_types(code))").eq("shipment_id", shipmentId).neq("status", "superseded"),
    loadShipmentDocumentCheck(supabase, shipmentId),
  ]);
  const transportIds = (transports ?? []).map(transport => transport.id as string);
  const linkFilter = transportIds.length
    ? `and(entity_type.eq.shipment,entity_id.eq.${shipmentId}),and(entity_type.eq.shipment_transport,entity_id.in.(${transportIds.join(",")}))`
    : `and(entity_type.eq.shipment,entity_id.eq.${shipmentId})`;
  const [links, requirements] = await Promise.all([
    supabase.from("document_links").select("document:documents(id,document_type_id,status,archived_at,type:document_types(name_ru))").is("removed_at", null).or(linkFilter),
    supabase.from("document_requirements").select("id,document_type_id,applies_to,shipment_type,process_template_id,route_id,is_mandatory,is_active,due_description,type:document_types(name_ru),stage:shipment_stages(name,sequence_order)").eq("is_active", true),
  ]);

  let drive: { uploadable: number; workbook: boolean; bound: boolean } = { uploadable: 0, workbook: false, bound: false };
  if (permissions["documents.drive.view"]) {
    try {
      const db = await shipmentDriveGateway(supabase);
      const [binding, files] = await Promise.all([
        db.from("shipment_drive_folders").select("folder_id").eq("shipment_id", shipmentId).maybeSingle(),
        db.from("shipment_drive_files").select("name,mime_type,size,present,imported_document_id").eq("shipment_id", shipmentId).eq("present", true).limit(1000),
      ]);
      if (!binding.error && !files.error) {
        const rows = files.data ?? [];
        // Google tables are read where they are used («Вн расчеты», distribution); they are not files to upload. Neither are
        // files of another format or larger than the Drive limit: the folder list says why.
        drive = { bound: Boolean(binding.data), workbook: rows.some(file => isOrderWorkbook(file.name, file.mime_type)),
          uploadable: rows.filter(file => !file.imported_document_id && !file.mime_type.startsWith("application/vnd.google-apps")
            && supportedSource({ ...file, file_id: "", path: "", revision: "", imported_document_id: null, imported_revision: null }) && !tooLarge(file)).length };
      }
    } catch { /* the Drive block below shows the reason */ }
  }

  const one = <T,>(value: T | T[] | null | undefined) => (Array.isArray(value) ? value[0] : value ?? undefined);
  const documents: KitDocument[] = [];
  for (const row of (links.data ?? []) as unknown as { document: { id: string; document_type_id: string; status: string; archived_at: string | null; type: { name_ru: string } | { name_ru: string }[] | null } | null }[]) {
    const document = one(row.document);
    if (document && !document.archived_at && !documents.some(item => item.id === document.id))
      documents.push({ id: document.id, typeId: document.document_type_id, typeName: one(document.type)?.name_ru ?? "Документ", status: document.status });
  }
  const rules: KitRequirement[] = shipment ? applicableRequirements((requirements.data ?? []) as unknown as (DocumentRequirement & { type: unknown; stage: unknown })[], {
    type: shipment.type as string, process_template_id: shipment.process_template_id as string | null, route_id: shipment.route_id as string | null,
  }).map(rule => {
    const stage = one(rule.stage as { name: Record<string, string>; sequence_order: number } | null);
    return { typeId: rule.document_type_id, typeName: one(rule.type as { name_ru: string } | null)?.name_ru ?? "Документ", mandatory: rule.is_mandatory,
      stageName: stage?.name?.ru ?? null, stageOrder: stage?.sequence_order ?? null };
  }) : [];
  const currentOrder = one(shipment?.leading_stage as unknown as { sequence_order: number } | { sequence_order: number }[] | null)?.sequence_order ?? 1;
  const kit = kitRows(rules, documents, currentOrder);
  const findings = summarizeFindings(parseDocumentCheck(check.error ? null : check.data).findings);
  // Sticker layouts and photos of labels are not read or reconciled (reconcile.ts): never «to confirm» or «unread».
  const readable = (sources.data ?? []).filter(row => !isOutsideReconciliation(
    one(one(row.document as unknown as { type: { code: string } | { code: string }[] | null } | { type: { code: string } | { code: string }[] | null }[] | null)?.type)?.code));
  const cards = todoCards({
    uploadable: drive.uploadable,
    toConfirm: readable.filter(row => ["extracted", "needs_review"].includes(row.status as string)).length,
    // Spreadsheets of unknown type (plan-fact, self-inspection) are internal tables, not unread documents.
    unreadable: readable.filter(row => row.status === "failed" && !isInternalTable({ status: row.status as string, kind: row.source_kind as string,
      mimeType: one(row.version as unknown as { mime_type: string | null } | { mime_type: string | null }[] | null)?.mime_type })).length,
    errors: check.error ? 0 : findings.errors,
    workbook: drive.workbook,
  }, shipmentId);
  const ready = kit.flatMap(group => group.items).filter(item => item.tone === "ok").length;
  const total = kit.flatMap(group => group.items).filter(item => item.counted).length;

  const tab = `/shipments/${shipmentId}?tab=documents#`;
  const missingNow = kit.flatMap(group => group.items).filter(item => item.tone === "now").map(item => item.name);
  const kitBlock = kit.length > 0 && <section className="panel docs-kit" aria-labelledby="docs-kit-title">
    <div className="docs-kit-head"><h2 id="docs-kit-title">Комплект документов</h2><span>{total ? `Готово ${ready} из ${total}` : ""}{kit.some(group => group.items.some(item => item.tone === "later")) ? " · остальные понадобятся на следующих этапах" : ""}</span></div>
    <div className="docs-kit-grid">{kit.map(group => <div className="docs-kit-group" key={group.stage}>
      <span className="docs-kit-stage">{group.stage}</span>
      {group.items.map(item => <div className={`docs-kit-item docs-tone-${item.tone}`} key={`${group.stage}-${item.name}`}><span>{item.name}</span><b>{item.state}</b></div>)}
    </div>)}</div>
  </section>;

  return <div className="docs-overview">
    <nav className="docs-todo-line" aria-label="Что сделать сейчас">
      <strong>Что сделать сейчас:</strong>
      {cards.length ? cards.map(card => {
        // A link to a block of this tab stays on the page: the block opens and the page scrolls to it.
        const href = card.href.startsWith(tab) ? `#${card.href.slice(tab.length)}` : card.href;
        const text = `${card.count !== null ? `${card.count} ` : ""}${card.title} — ${card.action.toLocaleLowerCase("ru")}`;
        return href.startsWith("#") ? <a key={card.key} className={`docs-todo-chip docs-tone-${card.tone}`} href={href} title={card.hint}>{text}</a>
          : <Link key={card.key} className={`docs-todo-chip docs-tone-${card.tone}`} href={href} title={card.hint}>{text}</Link>;
      }) : <span className="docs-todo-none">по документам делать ничего не нужно</span>}
    </nav>
    {kitBlock && <TabFold fold={kitFold} id="shipdocs.kit" title="Комплект документов"
      summary={`${total ? `готово ${ready} из ${total}` : "обязательных документов нет"}${missingNow.length ? ` · не хватает: ${missingNow.join(", ")}` : ""}`}
      alert={missingNow.length ? <span className="doc-check-state doc-check-error">нужен сейчас: {missingNow.length}</span> : undefined}>{kitBlock}</TabFold>}
  </div>;
}
