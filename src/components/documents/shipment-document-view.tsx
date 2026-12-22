import Link from "next/link";
import { addDocumentVersionAction, clearDocumentAutofillAction, updateDocumentAction } from "@/app/documents/actions";
import { createDocumentCheckTaskAction } from "@/app/shipments/document-check-actions";
import { PendingSubmitButton } from "@/components/pending-submit-button";
import { requireUser } from "@/lib/auth/access";
import { FIELD_LABELS, describeValues, type CheckFinding } from "@/lib/document-check/rules";
import { DOCUMENT_FILE_ACCEPT, MAX_DOCUMENT_FILE_SIZE_LABEL } from "@/lib/documents/files";
import { formatDate } from "@/lib/documents/labels";
import type { ShipmentDocument } from "@/lib/documents/shipment-list";
import { loadPermissions } from "@/lib/permissions";
import type { buildShipmentDocumentReadiness } from "@/lib/templates/readiness";
import { DocumentScope } from "./document-scope";
import { DocumentSheet } from "./document-sheet";
import { ShipmentSourceDocumentsPanel } from "./shipment-source-documents-panel";

type Card = { document_type_id: string; title: string; document_number: string | null; document_date: string | null; valid_until: string | null;
  language: string | null; amount: number | null; currency_id: string | null; description: string | null };

/** Everything about one document of a shipment in one place: the sheet, what is wrong with it, what was read in it,
 *  its card and what can be done with it (22.12.2026). The forms are the ones other pages use. */
export async function ShipmentDocumentView({ shipmentId, document, findings, next, readiness, canUpdate, canSplit, editing }: {
  shipmentId: string; document: ShipmentDocument; findings: CheckFinding[]; next: string | null;
  readiness?: ReturnType<typeof buildShipmentDocumentReadiness> | null; canUpdate: boolean; canSplit: boolean; editing: boolean;
}) {
  const { supabase } = await requireUser();
  const [permissions, { data }, { data: types }] = await Promise.all([
    loadPermissions(supabase, ["tasks.create"] as const),
    supabase.from("documents").select("document_type_id,title,document_number,document_date,valid_until,language,amount,currency_id,description").eq("id", document.id).maybeSingle(),
    canUpdate ? supabase.from("document_types").select("id,name_ru,is_active").order("sort_order") : { data: [] },
  ]);
  const card = data as Card | null;
  const own = findings.filter(finding => finding.documentId === document.id);
  const errors = own.filter(finding => finding.severity === "error"), warnings = own.filter(finding => finding.severity !== "error");
  const line = (finding: CheckFinding) => <div key={finding.key} className={`doc-finding doc-finding-${finding.severity}`}>
    <div><strong>{finding.message}</strong><small>{[finding.field && FIELD_LABELS[finding.field], describeValues(finding)].filter(Boolean).join(" · ")}</small></div>
    {permissions["tasks.create"] && <form action={createDocumentCheckTaskAction}><input type="hidden" name="shipment_id" value={shipmentId}/><input type="hidden" name="finding_key" value={finding.key}/>
      <PendingSubmitButton className="ghost compact" pendingText="Создаём…">Создать задачу</PendingSubmitButton></form>}
  </div>;
  const download = document.file && `/documents/${document.id}/download?version=${document.file.id}`;
  const requisites: [string, string][] = card ? [["Вид", document.typeName], ["Номер", card.document_number ?? ""], ["Дата", card.document_date ? formatDate(card.document_date) : ""],
    ["Действует до", card.valid_until ? formatDate(card.valid_until) : ""], ["Название", card.title]] : [];
  return <DocumentScope shipmentId={shipmentId} documentId={document.id}>
    {errors.map(line)}
    {errors.length > 0 && <p className="form-help">Замечание уйдёт, когда данные документа и карточки поставки совпадут: исправьте то, что неверно.</p>}
    {warnings.length > 0 && <details className="docs-collapse doc-warnings"><summary>Предупреждения Nexus: {warnings.length}</summary>{warnings.map(line)}</details>}
    <div className="doc-two">
      <DocumentSheet documentId={document.id} file={document.file} title={`${document.typeName}${document.number ? ` № ${document.number}` : ""}`}/>
      <div className="doc-side">
        <ShipmentSourceDocumentsPanel shipmentId={shipmentId} readiness={readiness}
          only={{ documentId: document.id, next, autofilled: canUpdate && document.autofilled.length > 0, clean: errors.length === 0 }}/>
        {card && <details className="doc-card-edit" open={editing && canUpdate}>
          <summary><span className="doc-card-values">{requisites.filter(([, value]) => value).map(([label, value]) => <span key={label}><small>{label}</small><b>{value}</b></span>)}</span>
            {canUpdate && <span className="review-pen" title="Изменить данные документа"><span aria-hidden="true">✎</span><span className="sr-only">Изменить данные документа</span></span>}</summary>
          {canUpdate && <form action={updateDocumentAction} className="doc-form">
            <input type="hidden" name="document_id" value={document.id}/>
            {/* The form writes the whole card: what is not shown here stays as it is. */}
            <input type="hidden" name="language" value={card.language ?? ""}/><input type="hidden" name="amount" value={card.amount ?? ""}/>
            <input type="hidden" name="currency_id" value={card.currency_id ?? ""}/><input type="hidden" name="description" value={card.description ?? ""}/>
            <label className="doc-form-full">Вид документа<select name="document_type_id" required defaultValue={card.document_type_id}>
              {(types ?? []).filter(type => type.is_active || type.id === card.document_type_id).map(type => <option key={type.id} value={type.id}>{type.name_ru}</option>)}</select></label>
            <label>Номер<input name="document_number" maxLength={120} defaultValue={card.document_number ?? ""}/></label>
            <label>Дата<input name="document_date" type="date" defaultValue={card.document_date ?? ""}/></label>
            <label>Действует до<input name="valid_until" type="date" defaultValue={card.valid_until ?? ""}/></label>
            <label className="doc-form-full">Название<input name="title" required maxLength={300} defaultValue={card.title}/></label>
            <PendingSubmitButton className="primary compact" pendingText="Сохраняем…">Сохранить</PendingSubmitButton>
          </form>}
        </details>}
        {canUpdate && document.autofilled.length > 0 && !["review", "pending"].includes(document.reading) && <form action={clearDocumentAutofillAction} className="doc-autofill">
          <input type="hidden" name="document_id" value={document.id}/>
          <span>Заполнил Nexus: {document.autofilled.join(", ")}.</span><PendingSubmitButton className="ghost compact" pendingText="Сохраняем…">Проверено</PendingSubmitButton></form>}
        <p className="doc-actions">
          {download && <a className="ghost button-link compact" href={download}>Скачать</a>}
          {canSplit && document.splittable && <Link className="ghost button-link compact" prefetch={false} href={`/shipments/${shipmentId}/split/${document.id}`}>Разделить скан</Link>}
          <Link className="ghost button-link compact" prefetch={false} href={`/documents/${document.id}`}>Карточка документа</Link>
        </p>
        {canUpdate && <details className="docs-collapse"><summary>Заменить файл</summary>
          <form action={addDocumentVersionAction} className="doc-form">
            <input type="hidden" name="document_id" value={document.id}/>
            <label className="doc-form-full">Новый файл, до {MAX_DOCUMENT_FILE_SIZE_LABEL}<input name="file" type="file" required accept={DOCUMENT_FILE_ACCEPT}/></label>
            <label className="doc-form-full">Почему заменяем<input name="comment" maxLength={500}/></label>
            <PendingSubmitButton className="primary compact" pendingText="Загружаем…">Заменить</PendingSubmitButton>
          </form><p className="form-help">Прежний файл останется в версиях документа.</p></details>}
        {document.notes.map(note => <p className="form-help" key={note}>{note}</p>)}
      </div>
    </div>
  </DocumentScope>;
}
