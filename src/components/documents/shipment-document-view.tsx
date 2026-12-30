import Link from "next/link";
import { archiveDocumentAction, clearDocumentAutofillAction } from "@/app/documents/actions";
import { createDocumentCheckTaskAction } from "@/app/shipments/document-check-actions";
import { PendingSubmitButton } from "@/components/pending-submit-button";
import { requireUser } from "@/lib/auth/access";
import { FIELD_LABELS, describeValues, type CheckFinding } from "@/lib/document-check/rules";
import { resolveLinkTargets } from "@/lib/documents/link-objects";
import type { ShipmentDocument } from "@/lib/documents/shipment-list";
import { loadPermissions } from "@/lib/permissions";
import type { buildShipmentDocumentReadiness } from "@/lib/templates/readiness";
import { DocumentDelete } from "./document-delete";
import { DocumentRequisites, ReplaceDocumentFile, type DocumentCard } from "./document-requisites";
import { DocumentScope } from "./document-scope";
import { DocumentSheet } from "./document-sheet";
import { ShipmentSourceDocumentsPanel } from "./shipment-source-documents-panel";

/** Where the document stands besides this shipment: «Удалить» takes it from there too. */
async function otherPlaces(supabase: Awaited<ReturnType<typeof requireUser>>["supabase"], documentId: string, shipmentId: string): Promise<string[]> {
  const { data } = await supabase.from("document_links").select("entity_type,entity_id").eq("document_id", documentId).is("removed_at", null);
  const targets = await resolveLinkTargets(supabase, data ?? []);
  return [...new Set([...targets.values()].filter(target => target.href !== `/shipments/${shipmentId}`).map(target => target.label))];
}

/** Everything about one document of a shipment in one place: the sheet, what is wrong with it, what was read in it,
 *  its card and what can be done with it (22.12.2026). The forms are the ones other pages use. */
export async function ShipmentDocumentView({ shipmentId, document, findings, next, readiness, canUpdate, canDelete, canSplit, editing }: {
  shipmentId: string; document: ShipmentDocument; findings: CheckFinding[]; next: string | null;
  readiness?: ReturnType<typeof buildShipmentDocumentReadiness> | null; canUpdate: boolean; canDelete: boolean; canSplit: boolean; editing: boolean;
}) {
  const { supabase } = await requireUser();
  const [permissions, { data }, { data: types }, elsewhere] = await Promise.all([
    loadPermissions(supabase, ["tasks.create"] as const),
    supabase.from("documents").select("document_type_id,title,document_number,document_date,valid_until,language,amount,currency_id,description").eq("id", document.id).maybeSingle(),
    canUpdate ? supabase.from("document_types").select("id,name_ru,is_active").order("sort_order") : { data: [] },
    canDelete ? otherPlaces(supabase, document.id, shipmentId) : [],
  ]);
  const card = data as DocumentCard | null;
  const own = findings.filter(finding => finding.documentId === document.id);
  const errors = own.filter(finding => finding.severity === "error"), warnings = own.filter(finding => finding.severity === "warning"), notes = own.filter(finding => finding.severity === "info");
  const line = (finding: CheckFinding) => <div key={finding.key} className={`doc-finding doc-finding-${finding.severity}`}>
    <div><strong>{finding.message}</strong><small>{[finding.field && FIELD_LABELS[finding.field], describeValues(finding)].filter(Boolean).join(" · ")}</small></div>
    {permissions["tasks.create"] && finding.severity !== "info" && <form action={createDocumentCheckTaskAction}><input type="hidden" name="shipment_id" value={shipmentId}/><input type="hidden" name="finding_key" value={finding.key}/>
      <PendingSubmitButton className="ghost compact" pendingText="Создаём…">Создать задачу</PendingSubmitButton></form>}
  </div>;
  const download = document.file && `/documents/${document.id}/download?version=${document.file.id}`;
  return <DocumentScope shipmentId={shipmentId} documentId={document.id}>
    {errors.map(line)}
    {errors.length > 0 && <p className="form-help">Замечание уйдёт, когда данные документа и карточки поставки совпадут: исправьте то, что неверно.</p>}
    {notes.map(line)}
    {warnings.length > 0 && <details className="docs-collapse doc-warnings"><summary>Предупреждения Nexus: {warnings.length}</summary>{warnings.map(line)}</details>}
    <div className="doc-two">
      <DocumentSheet documentId={document.id} file={document.file} title={`${document.typeName}${document.number ? ` № ${document.number}` : ""}`}/>
      <div className="doc-side">
        <ShipmentSourceDocumentsPanel shipmentId={shipmentId} readiness={readiness}
          only={{ documentId: document.id, next, autofilled: canUpdate && document.autofilled.length > 0, clean: errors.length === 0 }}/>
        {card && <DocumentRequisites documentId={document.id} typeName={document.typeName} card={card} types={types ?? []} canUpdate={canUpdate} editing={editing}/>}
        {canUpdate && document.autofilled.length > 0 && !["review", "pending"].includes(document.reading) && <form action={clearDocumentAutofillAction} className="doc-autofill">
          <input type="hidden" name="document_id" value={document.id}/>
          <span>Заполнил Nexus: {document.autofilled.join(", ")}.</span><PendingSubmitButton className="ghost compact" pendingText="Сохраняем…">Проверено</PendingSubmitButton></form>}
        <div className="doc-actions">
          {download && <a className="ghost button-link compact" href={download}>Скачать</a>}
          {canSplit && document.splittable && <Link className="ghost button-link compact" prefetch={false} href={`/shipments/${shipmentId}/split/${document.id}`}>Разделить скан</Link>}
          <Link className="ghost button-link compact" prefetch={false} href={`/documents/${document.id}`}>Карточка документа</Link>
          {canDelete && <DocumentDelete documentId={document.id} action={archiveDocumentAction} elsewhere={elsewhere}/>}
        </div>
        {canUpdate && <ReplaceDocumentFile documentId={document.id}/>}
        {document.notes.map(note => <p className="form-help" key={note}>{note}</p>)}
      </div>
    </div>
  </DocumentScope>;
}
