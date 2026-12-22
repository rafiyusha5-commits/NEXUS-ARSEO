import { WorkflowHelp } from "@/components/workflow-help";
import Link from "next/link";
import { notFound } from "next/navigation";
import { PortalSidebar } from "@/components/portal-sidebar";
import { requirePortalUser } from "@/lib/auth/access";
import { formatFileSize } from "@/lib/documents/files.ts";
import { formatDate, formatDateTime } from "@/lib/documents/labels.ts";
import { isUuid } from "@/lib/documents/rules.ts";

type PortalDocument = {
  id: string; title: string; description: string | null; document_number: string | null; document_date: string | null;
  status: string; created_at: string; type_name: string; version_id: string; version_number: number;
  original_filename: string; file_size_bytes: number; uploaded_at: string;
};

export default async function PortalDocumentPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ error?: string }> }) {
  const { id } = await params;
  const notice = await searchParams;
  if (!isUuid(id)) notFound();
  const { supabase, profile } = await requirePortalUser();
  const { data: permissionData } = await supabase.rpc("my_external_document_permissions");
  const flags = (permissionData ?? {}) as { view?: boolean; download?: boolean };
  if (!flags.view) notFound();
  const { data: rows } = await supabase.rpc("my_external_document", { p_document_id: id });
  const document = ((rows ?? []) as PortalDocument[])[0];
  if (!document) notFound();
  await supabase.rpc("record_external_document_access", { p_document_id: id, p_action: "view" });
  return <main className="app-shell">
    <PortalSidebar profile={profile} active="documents" />
    <section className="workspace admin-workspace portal-workspace">
      <header className="topbar"><div><p className="eyebrow">{document.title === document.type_name ? "Документ" : document.title}</p><h1>{document.type_name ?? "Документ"}{document.document_number ? ` № ${document.document_number}` : ""}</h1></div>
        <div className="topbar-actions">{flags.download && <a className="primary button-link" href={`/portal/documents/${id}/download?version=${document.version_id}`}>Скачать</a>}<Link className="ghost button-link" href="/portal/documents">Все документы</Link></div></header>
      <WorkflowHelp section="portal"/>
      {notice.error && <div className="login-error admin-message">{notice.error}</div>}
      <section className="panel admin-section">
        <div className="operation-facts"><div><small>Дата документа</small><strong>{formatDate(document.document_date)}</strong></div><div><small>Файл</small><strong>{document.original_filename}</strong></div>
          <div><small>Размер</small><strong>{formatFileSize(document.file_size_bytes)}</strong></div><div><small>Загружен</small><strong>{formatDateTime(document.uploaded_at)}</strong></div></div>
        {document.description && <p className="doc-description">{document.description}</p>}
        {!flags.download && <p className="form-help">Скачивание отключено. Обратитесь к менеджеру ARSEO.</p>}
      </section>
    </section>
  </main>;
}
