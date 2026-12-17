import Link from "next/link";
import { requireUser } from "@/lib/auth/access";
import { loadPermissions } from "@/lib/permissions";
import { loadShipmentDocumentCheck } from "@/lib/document-check/load";
import { parseDocumentCheck, summarizeFindings } from "@/lib/document-check/rules";
import { shipmentDriveGateway } from "@/lib/google/shipment-gateway";
import { isOrderWorkbook } from "@/lib/shipments/order-workbook";
import { supportedSource, tooLarge } from "@/lib/google/folder-reconciliation";
import { todoCards } from "@/lib/documents/overview";
import { isInternalTable, isOutsideReconciliation } from "@/lib/documents/reconcile";

// The top of the «Документы» tab (2026-11-23): what to do now, one line of short links to the blocks below. Display
// only. The document set by stage is part of the documents table since 17.12.2026 (shipment-documents-panel.tsx).
export async function ShipmentDocumentsOverview({ shipmentId }: { shipmentId: string }) {
  // The render's own client (requireUser is memoized per render): permissions the page already asked for are
  // answered without another round trip (src/lib/permissions.ts).
  const { supabase } = await requireUser();
  const permissions = await loadPermissions(supabase, ["documents.view", "shipments.view", "documents.drive.view"] as const);
  if (!permissions["documents.view"] || !permissions["shipments.view"]) return null;

  const [sources, check] = await Promise.all([
    supabase.from("shipment_source_extractions").select("status,reviewed_at,source_kind,version:document_versions!shipment_source_extractions_document_version_id_fkey(mime_type),document:documents(type:document_types(code))").eq("shipment_id", shipmentId).neq("status", "superseded"),
    loadShipmentDocumentCheck(supabase, shipmentId),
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
  const tab = `/shipments/${shipmentId}?tab=documents#`;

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
  </div>;
}
