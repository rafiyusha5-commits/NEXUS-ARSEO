import { addDocumentVersionAction, updateDocumentAction } from "@/app/documents/actions";
import { PendingSubmitButton } from "@/components/pending-submit-button";
import { DOCUMENT_FILE_ACCEPT, DOCUMENT_FILE_TYPES_LABEL, MAX_DOCUMENT_FILE_SIZE_LABEL } from "@/lib/documents/files";
import { formatDate, languageLabel } from "@/lib/documents/labels";

export type DocumentCard = { document_type_id: string; title: string; document_number: string | null; document_date: string | null; valid_until: string | null;
  language: string | null; amount: number | null; currency_id: string | null; description: string | null };
type Option = { id: string; name_ru: string; is_active: boolean };

/** The data of a document with ✎ beside them (owner request 21.12.2026): the values, and on ✎ the form in their place.
 *  With `currencies` — the whole card; without — over the shipment, where the sum and the language stay as they are. */
export function DocumentRequisites({ documentId, typeName, card, types, currencies, canUpdate, editing }: {
  documentId: string; typeName: string; card: DocumentCard; types: readonly Option[]; currencies?: readonly { id: string; code: string }[]; canUpdate: boolean; editing: boolean;
}) {
  const currency = currencies?.find(item => item.id === card.currency_id)?.code ?? "";
  const values: [string, string][] = ([["Вид", typeName], ["Номер", card.document_number ?? ""], ["Дата", card.document_date ? formatDate(card.document_date) : ""],
    ["Действует до", card.valid_until ? formatDate(card.valid_until) : ""], ["Название", card.title],
    ...(currencies ? [["Сумма", card.amount === null ? "" : `${Number(card.amount).toLocaleString("ru-RU", { minimumFractionDigits: 2 })} ${currency}`.trim()],
      ["Язык", languageLabel[card.language ?? ""] ?? ""], ["Описание", card.description ?? ""]] : [])] as [string, string][]).filter(([, value]) => value);
  return <details className="doc-card-edit" open={editing && canUpdate}>
    <summary><span className="doc-card-values">{values.map(([label, value]) => <span key={label}><small>{label}</small><b>{value}</b></span>)}</span>
      {canUpdate && <span className="review-pen" title="Изменить данные документа"><span aria-hidden="true">✎</span><span className="sr-only">Изменить данные документа</span></span>}</summary>
    {canUpdate && <form action={updateDocumentAction} className="doc-form">
      <input type="hidden" name="document_id" value={documentId}/>
      {/* The form writes the whole card: what is not shown stays as it is. */}
      {!currencies && <><input type="hidden" name="language" value={card.language ?? ""}/><input type="hidden" name="amount" value={card.amount ?? ""}/>
        <input type="hidden" name="currency_id" value={card.currency_id ?? ""}/><input type="hidden" name="description" value={card.description ?? ""}/></>}
      <label className="doc-form-full">Вид документа<select name="document_type_id" required defaultValue={card.document_type_id}>
        {types.filter(type => type.is_active || type.id === card.document_type_id).map(type => <option key={type.id} value={type.id}>{type.name_ru}</option>)}</select></label>
      <label>Номер<input name="document_number" maxLength={120} defaultValue={card.document_number ?? ""}/></label>
      <label>Дата<input name="document_date" type="date" defaultValue={card.document_date ?? ""}/></label>
      <label>Действует до<input name="valid_until" type="date" defaultValue={card.valid_until ?? ""}/></label>
      {currencies && <>
        <label>Язык<select name="language" defaultValue={card.language ?? ""}><option value="">Не указан</option>
          {Object.entries(languageLabel).map(([code, label]) => <option value={code} key={code}>{label}</option>)}</select></label>
        <label>Сумма<input name="amount" inputMode="decimal" defaultValue={card.amount ?? ""}/></label>
        <label>Валюта<select name="currency_id" defaultValue={card.currency_id ?? ""}><option value="">—</option>
          {currencies.map(item => <option value={item.id} key={item.id}>{item.code}</option>)}</select></label>
      </>}
      <label className="doc-form-full">Название<input name="title" required maxLength={300} defaultValue={card.title}/></label>
      {currencies && <label className="doc-form-full">Описание<textarea name="description" maxLength={4000} rows={2} defaultValue={card.description ?? ""}/></label>}
      <PendingSubmitButton className="primary compact" pendingText="Сохраняем…">Сохранить</PendingSubmitButton>
    </form>}
  </details>;
}

/** A new file of the same document; the former one stays in its history. */
export function ReplaceDocumentFile({ documentId }: { documentId: string }) {
  return <details className="docs-collapse"><summary>Заменить файл</summary>
    <form action={addDocumentVersionAction} className="doc-form">
      <input type="hidden" name="document_id" value={documentId}/>
      <label className="doc-form-full">Новый файл<input name="file" type="file" required accept={DOCUMENT_FILE_ACCEPT}/></label>
      <label className="doc-form-full">Почему заменяем<input name="comment" maxLength={500} placeholder="Например: исправлена сумма"/></label>
      <PendingSubmitButton className="primary compact" pendingText="Загружаем…">Заменить</PendingSubmitButton>
    </form><p className="form-help">{DOCUMENT_FILE_TYPES_LABEL}, до {MAX_DOCUMENT_FILE_SIZE_LABEL}. Прежний файл останется в истории документа.</p></details>;
}
