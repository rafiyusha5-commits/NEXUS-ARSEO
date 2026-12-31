import { EnteredForm } from "@/components/entered-form";
import { PendingSubmitButton } from "@/components/pending-submit-button";

type Action = (form: FormData) => void | Promise<void>;

/** What deleting means, the reason and the second press. The document goes to the archive: «Вернуть документ» on its
 *  page brings it back. `returnShipment` — the list of which shipment opens after it. */
export function DocumentDeleteForm({ documentId, action, elsewhere = [], returnShipment, onCancel }: {
  documentId: string; action: Action; /** Where else the document stands: it leaves there too. */ elsewhere?: readonly string[];
  returnShipment?: string; onCancel?: () => void;
}) {
  return <EnteredForm action={action} className="doc-form doc-delete-form">
    <input type="hidden" name="document_id" value={documentId}/>
    {returnShipment && <input type="hidden" name="return_shipment" value={returnShipment}/>}
    <p className="doc-form-full">Документ уйдёт из поставки, сверки и проверок. Файл останется в архиве, документ можно вернуть. На Google Drive ничего не изменится.</p>
    {elsewhere.length > 0 && <p className="doc-finding doc-form-full">Документ указан ещё здесь: {elsewhere.join(", ")}. Оттуда он тоже уйдёт.</p>}
    <label className="doc-form-full">Причина<input name="reason" required minLength={3} maxLength={500} defaultValue="Загружен по ошибке"/></label>
    <div className="doc-delete-buttons doc-form-full"><PendingSubmitButton className="ghost compact danger-text" pendingText="Удаляем…">Удалить документ</PendingSubmitButton>
      {onCancel && <button type="button" className="ghost compact" onClick={onCancel}>Отмена</button>}</div>
  </EnteredForm>;
}

/** «Удалить» (owner request 30.12.2026: a file too many comes from Google Drive by mistake) in an open document: one
 *  button, the form opens in its place. In the list — document-todo-list.tsx. */
export function DocumentDelete({ documentId, action, elsewhere }: { documentId: string; action: Action; elsewhere?: readonly string[] }) {
  return <details className="doc-delete"><summary className="ghost button-link compact danger-text">Удалить</summary>
    <DocumentDeleteForm documentId={documentId} action={action} elsewhere={elsewhere}/></details>;
}
