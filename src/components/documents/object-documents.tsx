import Link from "next/link";
import type { ReactNode } from "react";
import { requireUser } from "@/lib/auth/access";
import { loadObjectDocuments } from "@/lib/documents/journal-load";
import { todayIso } from "@/lib/documents/rules.ts";
import { loadDocumentPermissions } from "@/lib/documents/supabase-gateway.ts";
import { objectDocumentList, type DocumentItem } from "@/lib/documents/todo-list";
import { BulkDocumentUpload } from "./bulk-document-upload";
import { DocumentDrawer } from "./document-drawer";
import { DocumentTodoListView } from "./document-todo-list";

export type ObjectDocumentsQuery = { panel?: string; error?: string; success?: string };

/**
 * «Документы» of an order, a counterparty, a product, a warehouse, a batch (owner decision 22.12.2026): the same list
 * as in a shipment — what to do, then «Готово». A row opens the card of the document. Files are added in place.
 */
export async function ObjectDocuments({ links, scope, tab, query, upload, uploadTitle = "Загрузить файлы", first = [], menus, empty }: {
  links: readonly { type: string; id: string }[]; /** «товара», «склада» — after the number of documents. */ scope: string;
  /** The address of the tab: closes the panel. */ tab: string; query: ObjectDocumentsQuery;
  /** «product:ID» — new files belong to it; a form of its own (a customer order); without it nothing is added here. */ upload?: string | ReactNode;
  uploadTitle?: string; /** Things to do that are not documents yet: a guarantee letter. */ first?: readonly DocumentItem[]; menus?: ReactNode; empty?: string;
}) {
  const { supabase } = await requireUser();
  const permissions = await loadDocumentPermissions(supabase);
  const documents = permissions.view ? await loadObjectDocuments(supabase, links) : [];
  const adding = Boolean(upload) && permissions.create;
  const open = adding && query.panel === "upload";
  const { data: types } = open && typeof upload === "string"
    ? await supabase.from("document_types").select("id,code,name_ru,category").eq("is_active", true).order("sort_order") : { data: null };
  // A document of a shipment is checked in the shipment, over its own list.
  const shipments = new Map((documents ?? []).flatMap(document => { const at = document.links.find(link => link.type === "shipment"); return at ? [[document.id, at.id] as const] : []; }));
  const list = objectDocumentList(documents ?? [], { today: todayIso(), href: id => shipments.has(id) ? `/shipments/${shipments.get(id)}?tab=documents&doc=${id}` : `/documents/${id}` });

  return <>
    <DocumentTodoListView list={{ ...list, todo: [...first, ...list.todo] }} scope={scope} shown={`${query.panel ?? ""}`}
      empty={!permissions.view ? "Документы видны с правом просмотра документов." : empty}
      notice={documents === null ? <p className="login-error">Не удалось загрузить документы. Обновите страницу.</p> : undefined}
      menus={(adding || menus) && <>{adding && <Link className="primary button-link" href={`${tab}&panel=upload`} prefetch={false} scroll={false}>+ Добавить</Link>}{menus}</>}/>
    {open && <DocumentDrawer title={uploadTitle} closeHref={tab}>
      {query.error && <div className="login-error admin-message">{query.error}</div>}
      {query.success && <div className="login-success admin-message" role="status">{query.success}</div>}
      {typeof upload === "string" ? <BulkDocumentUpload primaryLink={upload} types={(types ?? []).map(type => ({ id: type.id, code: type.code, name: type.name_ru, category: type.category }))}/> : upload}
    </DocumentDrawer>}
  </>;
}
