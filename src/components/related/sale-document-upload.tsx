import type { SupabaseClient } from "@supabase/supabase-js";
import { PendingSubmitButton } from "@/components/pending-submit-button";
import { attachSaleDocumentAction } from "@/app/sales/document-actions";
import { DOCUMENT_FILE_ACCEPT, DOCUMENT_FILE_TYPES_LABEL, MAX_DOCUMENT_FILE_SIZE_LABEL } from "@/lib/documents/files";
import { saleDocumentTypes, type SaleDocumentType } from "@/lib/sales/sale-documents";

// Attaching a file to the customer order itself (owner decision 09.12.2026, part Б). Shown to employees who may
// create documents; the database checks the right and that the employee sees the order.
export async function loadSaleDocumentTypes(supabase: SupabaseClient) {
  const { data } = await supabase.from("document_types").select("id,code,name_ru").eq("is_active", true);
  return saleDocumentTypes((data ?? []) as SaleDocumentType[]);
}

export function SaleDocumentUpload({ saleId, types, returnTab }: { saleId: string; types: SaleDocumentType[]; returnTab: "documents" | "related" }) {
  if (!types.length) return <p className="form-help">В справочнике нет видов документов для заказа. Обратитесь к администратору.</p>;
  return <form action={attachSaleDocumentAction} className="related-upload">
    <input type="hidden" name="sale_id" value={saleId}/>
    <input type="hidden" name="return_tab" value={returnTab}/>
    <label>Вид документа<select name="document_type_id" required defaultValue={types[0].id}>
      {types.map(type => <option value={type.id} key={type.id}>{type.name_ru}</option>)}
    </select></label>
    <label>Номер<input name="document_number" maxLength={120} placeholder="необязательно"/></label>
    <label>Дата документа<input name="document_date" type="date"/></label>
    <label className="related-upload-file">Файл<input name="file" type="file" required accept={DOCUMENT_FILE_ACCEPT}/></label>
    <label className="related-upload-note">Примечание<input name="note" maxLength={1000} placeholder="необязательно"/></label>
    <PendingSubmitButton pendingText="Загружаем…" className="primary" type="submit">Прикрепить к заказу</PendingSubmitButton>
    <p className="form-help">Разрешены {DOCUMENT_FILE_TYPES_LABEL}, не больше {MAX_DOCUMENT_FILE_SIZE_LABEL}. Если такой файл уже есть в Nexus, например прикреплён к клиенту, он не загружается второй раз, а прикрепляется к заказу.</p>
  </form>;
}
