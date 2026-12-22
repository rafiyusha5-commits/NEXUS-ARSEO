import Link from "next/link";
import { changeGuaranteeStatus, createGuaranteeLetter } from "@/app/sales/actions";
import { DocumentDrawer } from "@/components/documents/document-drawer";
import { DocumentMenu } from "@/components/documents/document-menu";
import { DocumentTodoListView } from "@/components/documents/document-todo-list";
import { PendingSubmitButton } from "@/components/pending-submit-button";
import { loadSaleDocumentTypes, SaleDocumentUpload } from "@/components/related/sale-document-upload";
import { requireUser } from "@/lib/auth/access";
import { loadObjectDocuments } from "@/lib/documents/journal-load";
import { todayIso } from "@/lib/documents/rules.ts";
import { loadDocumentPermissions } from "@/lib/documents/supabase-gateway.ts";
import { saleDocumentList, type GuaranteeLetter } from "@/lib/sales/sale-document-list";

const statuses: Record<string, string> = { draft: "Черновик", approved: "Утверждено", sent: "Отправлено", accepted: "Принято клиентом", rejected: "Отклонено", cancelled: "Отменено" };

// «Документы» of a customer order (owner decision 22.12.2026): one list instead of three blocks — guarantee letters,
// files of the order, documents of the client. The letters and the upload are the former forms, opened on the right.
export async function SaleDocumentsTab({ saleId, customerId, letters, letterNeeded, lowShelf, editable, panel, error, success }: {
  saleId: string; customerId: string; letters: readonly (GuaranteeLetter & { items?: unknown[] | null })[];
  letterNeeded: boolean; lowShelf: boolean; editable: boolean; panel?: string; error?: string; success?: string;
}) {
  const { supabase } = await requireUser();
  const permissions = await loadDocumentPermissions(supabase);
  const [own, client, types] = await Promise.all([
    permissions.view ? loadObjectDocuments(supabase, [{ type: "sale", id: saleId }]) : [],
    permissions.view ? loadObjectDocuments(supabase, [{ type: "customer", id: customerId }]) : [],
    permissions.create && panel === "upload" ? loadSaleDocumentTypes(supabase) : null,
  ]);
  const tab = `/sales/${saleId}?tab=documents`;
  const active = letters.filter(letter => !["cancelled", "rejected"].includes(letter.status));
  const list = saleDocumentList({ tab, letters, letterNeeded, canPrepare: editable, own: own ?? [], client: client ?? [], today: todayIso() });
  const notice = <>{error && <div className="login-error admin-message">{error}</div>}{success && <div className="login-success admin-message" role="status">{success}</div>}</>;
  const hidden = <><input type="hidden" name="sale_id" value={saleId}/></>;

  return <>
    <DocumentTodoListView list={list} scope="по заказу и клиенту" shown={panel ?? ""} empty={permissions.view ? "К заказу ещё не прикреплён ни один документ." : "Файлы видны с правом просмотра документов."}
      notice={own === null || client === null ? <p className="login-error">Не удалось загрузить документы. Обновите страницу.</p> : undefined}
      menus={<>
        {permissions.create && <Link className="primary button-link" href={`${tab}&panel=upload`} prefetch={false} scroll={false}>+ Добавить</Link>}
        <DocumentMenu label="⋯" name="Другие действия с документами" className="ghost todo-more">
          <Link prefetch={false} scroll={false} href={`${tab}&panel=letter`}>Гарантийное письмо<small>проверить срок годности и подготовить</small></Link>
          <Link prefetch={false} href={`/sales/${saleId}?tab=related`}>Файлы поставок<small>документы, с которыми пришёл товар</small></Link>
          {permissions.view && <Link prefetch={false} href={`/documents?object=customer:${customerId}`}>Все документы клиента</Link>}
        </DocumentMenu>
      </>}/>
    {types && <DocumentDrawer title="Прикрепить файл к заказу" closeHref={tab}>{notice}<SaleDocumentUpload saleId={saleId} types={types}/></DocumentDrawer>}
    {panel === "letter" && <DocumentDrawer title="Гарантийное письмо" subtitle="Нужно, когда остаточный срок годности ниже требования клиента" closeHref={tab}>{notice}
      {!active.length && editable && <form action={createGuaranteeLetter} className="inline-action">{hidden}<input name="notes" aria-label="Комментарий к письму" placeholder="Комментарий к письму"/><PendingSubmitButton pendingText="Выполняем…" className="primary" type="submit">Проверить ОСГ и подготовить письмо</PendingSubmitButton></form>}
      {!lowShelf && !active.length && <p className="form-help">По последней проверке срок годности соответствует требованиям клиента. После задержки проверьте его заново перед подтверждением заказа.</p>}
      {lowShelf && !active.length && !editable && <p className="form-help">Письмо готовят, пока заказ не подтверждён. Верните заказ к подготовке во вкладке «Отгрузка».</p>}
      {letters.map(letter => <article className="reference-row" key={letter.id}><div><strong>{letter.letter_number}</strong><small>{statuses[letter.status] ?? letter.status} · позиций: {letter.items?.length ?? 0}</small></div>
        {letter.status === "draft" && <div className="inline-action"><form action={createGuaranteeLetter}>{hidden}<PendingSubmitButton pendingText="Выполняем…" className="secondary compact">Обновить состав</PendingSubmitButton></form>
          <form action={changeGuaranteeStatus}>{hidden}<input type="hidden" name="letter_id" value={letter.id}/><input type="hidden" name="status" value="approved"/><PendingSubmitButton pendingText="Выполняем…" className="secondary compact">Утвердить</PendingSubmitButton></form></div>}
        {letter.status === "approved" && <form action={changeGuaranteeStatus}>{hidden}<input type="hidden" name="letter_id" value={letter.id}/><input type="hidden" name="status" value="sent"/><PendingSubmitButton pendingText="Выполняем…" className="secondary compact">Отметить отправленным</PendingSubmitButton></form>}</article>)}
    </DocumentDrawer>}
  </>;
}
