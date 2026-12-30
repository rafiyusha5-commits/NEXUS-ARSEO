import { EnteredForm } from "@/components/entered-form";
import { PendingSubmitButton } from "@/components/pending-submit-button";

/** «Удалить» (owner request 30.12.2026: a file too many comes from Google Drive by mistake). One button; the reason and
 *  the second press open in its place. The document goes to the archive: «Вернуть» on its page brings it back. */
export function DocumentDelete({ documentId, action, elsewhere = [] }: {
  documentId: string; action: (form: FormData) => void | Promise<void>; /** Where else the document stands: it leaves there too. */ elsewhere?: readonly string[];
}) {
  return <details className="doc-delete"><summary className="ghost button-link compact danger-text">Удалить</summary>
    <EnteredForm action={action} className="doc-form">
      <input type="hidden" name="document_id" value={documentId}/>
      <p className="doc-form-full">Документ уйдёт из поставки, сверки и проверок. Файл останется в архиве, документ можно вернуть. На Google Drive ничего не изменится.</p>
      {elsewhere.length > 0 && <p className="doc-finding doc-form-full">Документ указан ещё здесь: {elsewhere.join(", ")}. Оттуда он тоже уйдёт.</p>}
      <label className="doc-form-full">Причина<input name="reason" required minLength={3} maxLength={500} defaultValue="Загружен по ошибке"/></label>
      <PendingSubmitButton className="ghost compact danger-text" pendingText="Удаляем…">Удалить документ</PendingSubmitButton>
    </EnteredForm></details>;
}
