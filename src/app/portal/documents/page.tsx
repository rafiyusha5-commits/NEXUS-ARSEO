import { PendingSubmitButton } from "@/components/pending-submit-button";
import { DocumentDrawer } from "@/components/documents/document-drawer";
import { WorkflowHelp } from "@/components/workflow-help";
import Link from "next/link";
import { PortalSidebar } from "@/components/portal-sidebar";
import { requirePortalUser } from "@/lib/auth/access";
import { DOCUMENT_FILE_ACCEPT, DOCUMENT_FILE_TYPES_LABEL, MAX_DOCUMENT_FILE_SIZE_LABEL } from "@/lib/documents/files.ts";
import { formatDate } from "@/lib/documents/labels.ts";
import { documentsCount } from "@/lib/documents/todo-list";
import { uploadPortalDocument } from "./actions";

type Flags = { view: boolean; download: boolean; upload: boolean };
type PortalDocument = { id: string; title: string; document_number: string | null; document_date: string | null; created_at: string; original_filename: string; status: string; type_name: string };

export default async function PortalDocumentsPage({ searchParams }: { searchParams: Promise<{ error?: string; success?: string; panel?: string }> }) {
  const params = await searchParams;
  const { supabase, profile } = await requirePortalUser();
  const [{ data: permissionData }, { data: types }] = await Promise.all([
    supabase.rpc("my_external_document_permissions"),
    supabase.from("document_types").select("id, name_ru").eq("is_active", true).order("sort_order"),
  ]);
  const flags = (permissionData ?? { view: false, download: false, upload: false }) as Flags;
  const { data: documents } = flags.view
    ? await supabase.rpc("my_external_documents")
    : { data: [] };
  const visibleDocuments = (documents ?? []) as PortalDocument[];

  const uploading = flags.upload && params.panel === "upload";
  const notices = <>{params.error && <div className="login-error admin-message">{params.error}</div>}{params.success && <div className="login-success admin-message" role="status">{params.success}</div>}</>;

  return <main className="app-shell">
    <PortalSidebar profile={profile} active="documents" />
    <section className="workspace admin-workspace portal-workspace">
      <header className="topbar"><div><p className="eyebrow">Кабинет клиента</p><h1>Документы</h1></div>
        {flags.upload && <div className="topbar-actions"><Link className="primary button-link" href="/portal/documents?panel=upload" prefetch={false} scroll={false}>+ Передать документ</Link></div>}</header>
      <WorkflowHelp section="portal"/>
      {!uploading && notices}
      {!flags.view && <section className="panel admin-section"><div className="empty-state">Просмотр документов не разрешён. Обратитесь к менеджеру ARSEO.</div></section>}
      {/* The same look as inside ARSEO (22.12.2026) without its marks: a client sees documents and a download, nothing else. */}
      {flags.view && <section className="todo-docs" aria-label="Документы">
        <div className="todo-head"><div><h2>Документы вашей компании</h2><p>{visibleDocuments.length ? documentsCount(visibleDocuments.length) : "ARSEO пока не открыл документы для вашей компании."}</p></div></div>
        {visibleDocuments.length > 0 && <div className="todo-list">{visibleDocuments.map(doc => <div className="todo-row portal-row" key={doc.id}>
          <span className="todo-text"><strong><Link href={`/portal/documents/${doc.id}`}>{doc.type_name ?? "Документ"}</Link></strong>
            <small>{[doc.document_number && `№ ${doc.document_number}`, doc.document_date && `от ${formatDate(doc.document_date)}`, doc.title !== doc.type_name && doc.title].filter(Boolean).join(" · ") || doc.original_filename}</small></span>
          {flags.download && <a className="todo-action" href={`/portal/documents/${doc.id}/download`}>Скачать</a>}
        </div>)}</div>}
      </section>}
      {uploading && <DocumentDrawer title="Передать документ в ARSEO" subtitle="Его увидят только ваша компания и сотрудники ARSEO" closeHref="/portal/documents">{notices}
        <form action={uploadPortalDocument} className="doc-form">
          <label className="doc-form-wide">Файл<input name="file" type="file" accept={DOCUMENT_FILE_ACCEPT} required /></label>
          <label>Тип<select name="document_type_id" required defaultValue=""><option value="" disabled>Выберите тип</option>{(types ?? []).map((type) => <option key={type.id} value={type.id}>{type.name_ru}</option>)}</select></label>
          <label className="doc-form-wide">Название<input name="title" maxLength={300} required /></label>
          <label>Номер<input name="document_number" maxLength={120} /></label>
          <label>Дата<input name="document_date" type="date" /></label>
          <label>Язык<select name="language" defaultValue=""><option value="">Не указан</option><option value="ru">Русский</option><option value="kk">Қазақша</option><option value="en">English</option><option value="other">Другой</option></select></label>
          <label className="doc-form-full">Комментарий<textarea name="description" maxLength={4000} rows={2} /></label>
          <PendingSubmitButton pendingText="Загружаем…" className="primary" type="submit">Загрузить</PendingSubmitButton>
        </form><p className="form-help">{DOCUMENT_FILE_TYPES_LABEL}, до {MAX_DOCUMENT_FILE_SIZE_LABEL}.</p>
      </DocumentDrawer>}
    </section>
  </main>;
}
