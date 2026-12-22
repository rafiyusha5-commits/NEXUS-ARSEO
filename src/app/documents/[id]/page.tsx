import { PendingSubmitButton } from "@/components/pending-submit-button";
import { WorkflowHelp } from "@/components/workflow-help";
import { DocumentRequisites, ReplaceDocumentFile, type DocumentCard } from "@/components/documents/document-requisites";
import { DocumentSheet } from "@/components/documents/document-sheet";
import { Fold } from "@/components/fold";
import { loadDocumentActions } from "@/lib/documents/load-actions";
import Link from "next/link";
import { notFound } from "next/navigation";
import { AppSidebar } from "@/components/app-sidebar";
import { requirePageUser } from "@/lib/auth/access";
import { formatFileSize } from "@/lib/documents/files.ts";
import { documentStatusLabel, formatDate, formatDateTime, linkEntityLabel, linkRoleLabel } from "@/lib/documents/labels.ts";
import { loadLinkOptions, resolveLinkTargets } from "@/lib/documents/link-objects.ts";
import { documentExpiry, isUuid, todayIso } from "@/lib/documents/rules.ts";
import { loadDocumentPermissions } from "@/lib/documents/supabase-gateway.ts";
import { selectAll } from "@/lib/supabase/select-all";
import { autofillFieldNames } from "@/lib/documents/autofill";
import {
  addDocumentLinkAction,
  archiveDocumentAction,
  clearDocumentAutofillAction,
  removeDocumentLinkAction,
  setDocumentExternalAccessAction,
} from "../actions";

type Named = { full_name: string } | { full_name: string }[] | null;
const one = <T,>(value: T | T[] | null | undefined) => (Array.isArray(value) ? value[0] : value ?? undefined);

export default async function DocumentPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ error?: string; success?: string; edit?: string }>;
}) {
  const { id } = await params;
  const notices = await searchParams;
  if (!isUuid(id)) notFound();

  const { profile, roles, supabase } = await requirePageUser();
  const permissions = await loadDocumentPermissions(supabase);
  if (!permissions.view) notFound();

  const [{ data: document }, { data: versions }, { data: links }, { data: types }, { data: currencies }, { data: customers }] = await Promise.all([
    supabase
      .from("documents")
      .select(
        "id, document_type_id, document_number, title, description, document_date, valid_until, status, language, amount, " +
          "current_version, original_filename, mime_type, file_size_bytes, created_at, updated_at, archived_at, archive_reason, counterparty_id, visibility, source, " +
          "type:document_types(code, name_ru, name_en, name_kk, category, has_validity_period), currency:currencies(id, code), " +
          "generations:document_generations(contains_prices), " +
          "uploader:profiles!documents_uploaded_by_fkey(full_name), archiver:profiles!documents_archived_by_fkey(full_name)",
      )
      .eq("id", id)
      .maybeSingle(),
    supabase
      .from("document_versions")
      .select("id, version_number, original_filename, mime_type, file_size_bytes, comment, is_current, uploaded_at, uploader:profiles!document_versions_uploaded_by_fkey(full_name)")
      .eq("document_id", id)
      .order("version_number", { ascending: false }),
    supabase
      .from("document_links")
      .select("id, entity_type, entity_id, link_role, created_at, creator:profiles!document_links_created_by_fkey(full_name)")
      .eq("document_id", id)
      .is("removed_at", null)
      .order("created_at"),
    supabase.from("document_types").select("id, name_ru, is_active").order("sort_order"),
    supabase.from("currencies").select("id, code").eq("is_active", true).order("code"),
    selectAll((from,to)=>supabase.from("counterparties").select("id,legal_name").contains("roles", ["customer"]).eq("status", "active").order("legal_name").order("id").range(from,to)),
  ]);

  if (!document) notFound();
  const doc = document as unknown as {
    id: string; document_type_id: string; document_number: string | null; title: string; description: string | null;
    document_date: string | null; valid_until: string | null; status: string; language: string | null; amount: number | null;
    current_version: number; original_filename: string | null; mime_type: string | null; file_size_bytes: number | null;
    created_at: string; updated_at: string; archived_at: string | null; archive_reason: string | null;
    counterparty_id: string | null; visibility: string; source: string;
    type: { code: string; name_ru: string; name_en: string | null; name_kk: string | null; has_validity_period: boolean } | null;
    generations: { contains_prices: boolean }[];
    currency: { id: string; code: string } | null; uploader: Named; archiver: Named;
  };
  const type = one(doc.type);
  const currency = one(doc.currency);
  const uploader = one(doc.uploader);
  const archiver = one(doc.archiver);
  const archived = doc.archived_at !== null;
  const canEdit = permissions.update && !archived;
  // Fields Nexus filled from the text of the document (202612130100); before the migration the column does not exist.
  const { data: autofillRow } = await supabase.from("documents").select("autofill").eq("id", doc.id).maybeSingle();
  // The language alone is not worth a check: Nexus fills it in nearly every document (audit 16.12.2026, Л5).
  const autofilled = autofillFieldNames(autofillRow?.autofill).filter(name => name !== "язык");
  const today = todayIso();
  const expiry = documentExpiry(archived ? null : doc.valid_until, today);
  const activeLinks = (links ?? []) as { id: string; entity_type: string; entity_id: string; link_role: string; created_at: string; creator: Named }[];
  const targets = await resolveLinkTargets(supabase, activeLinks);
  const linkOptions = canEdit ? await loadLinkOptions(supabase) : [];
  const documentActions = await loadDocumentActions(supabase, [doc.id]);
  const currentVersion = (versions ?? []).find((version) => version.is_current);
  const safeExternalTypes = new Set(["cmr", "ttn", "packing_list", "snt", "waybill", "certificate", "guarantee_letter"]);
  const generations = doc.generations ?? [];
  const canOfferExternalShare = doc.source === "external_upload" || (safeExternalTypes.has(type?.code ?? "") && generations.length > 0 && generations.every((generation) => !generation.contains_prices));

  const names = activeLinks.map(link => targets.get(`${link.entity_type}:${link.entity_id}`)).filter(target => target !== undefined);
  const reviews = documentActions[doc.id]?.reviews ?? [];
  const typeName = type?.name_ru ?? "Документ";
  const card: DocumentCard = { document_type_id: doc.document_type_id, title: doc.title, document_number: doc.document_number, document_date: doc.document_date, valid_until: doc.valid_until,
    language: doc.language, amount: doc.amount, currency_id: currency?.id ?? null, description: doc.description };

  return (
    <main className="app-shell">
      <AppSidebar profile={profile} roles={roles} active="documents" />
      <section className="workspace admin-workspace">
        <header className="topbar">
          <div>
            <p className="eyebrow">{doc.title === typeName ? "Документ" : doc.title}</p>
            <h1>{typeName}{doc.document_number ? ` № ${doc.document_number}` : ""}</h1>
          </div>
          <div className="topbar-actions">
            {archived
              ? <span className="doc-badge doc-archive-badge">В архиве</span>
              : doc.status === "rejected" ? <span className="doc-badge doc-status-rejected">{documentStatusLabel.rejected}</span> : null}
            <Link className="ghost button-link" href="/documents">Все документы</Link>
          </div>
        </header>
    <WorkflowHelp section="documents"/>

        {notices.error && <div className="login-error admin-message">{notices.error}</div>}
        {notices.success && <div className="login-success admin-message">{notices.success}</div>}
        {archived && (
          <div className="setup-notice">
            Документ перенесён в архив {formatDateTime(doc.archived_at)}{archiver ? ` (${archiver.full_name})` : ""}. Причина: {doc.archive_reason}.
            Файлы и история версий сохранены, изменения запрещены.
            {doc.archive_reason?.startsWith("Учебные проекты до рабочего пилота.") && <> Связи с учебными поставками сохранены в <Link href="/admin/archive">архиве проектов</Link>.</>}
          </div>
        )}
        {expiry.state === "expired" && <div className="login-error admin-message">Срок действия документа истёк {formatDate(doc.valid_until)}.</div>}
        {expiry.state === "expiring" && <div className="setup-notice">Срок действия истекает {formatDate(doc.valid_until)} — осталось {expiry.daysLeft} дн.</div>}

        {/* One look for every document (22.12.2026): the sheet, its data with ✎, what can be done; the rest is folded. */}
        <section className="panel admin-section doc-two document-page">
          <DocumentSheet documentId={doc.id} title={typeName} file={currentVersion ? { id: currentVersion.id, name: doc.original_filename ?? "файл", mimeType: doc.mime_type ?? "" } : null}/>
          <div className="doc-side">
            {reviews.map(review => review.checked
              ? <p className="doc-places" key={review.href}><small>Прочитанные данные проверены</small><Link prefetch={false} href={review.href}>Открыть в {review.shipment}</Link></p>
              : <p className="doc-finding" key={review.href}><span>Nexus прочитал этот документ. Сверьте прочитанное с листом.</span>
                <Link className="ghost button-link compact" prefetch={false} href={review.href}>Проверить в {review.shipment}</Link></p>)}
            <DocumentRequisites key={doc.updated_at} documentId={doc.id} typeName={typeName} card={card} types={types ?? []} currencies={currencies ?? []} canUpdate={canEdit} editing={notices.edit === "requisites"}/>
            {autofilled.length > 0 && canEdit && <form action={clearDocumentAutofillAction} className="doc-autofill"><input type="hidden" name="document_id" value={doc.id}/>
              <span>Заполнил Nexus: {autofilled.join(", ")}. Сверьте с листом.</span><PendingSubmitButton className="ghost compact" pendingText="Сохраняем…">Проверено</PendingSubmitButton></form>}
            <p className="doc-places"><small>К чему относится</small>{names.length ? names.map(target => target.href ? <Link key={target.label} href={target.href}>{target.label}</Link> : <span key={target.label}>{target.label}</span>) : <span>Не указано</span>}</p>
            <p className="doc-actions">{currentVersion && <a className="ghost button-link compact" href={`/documents/${doc.id}/download?version=${currentVersion.id}`}>Скачать</a>}</p>
            {canEdit && <ReplaceDocumentFile documentId={doc.id}/>}
          </div>
        </section>

        <Fold id="document-links" open={!activeLinks.length && !archived} defaultOpen={false} title="К чему относится" summary={names.length ? names.map(target => target.label).join(", ") : "не указано"}>
            <div className="compact-list">
              {activeLinks.map((link) => {
                const target = targets.get(`${link.entity_type}:${link.entity_id}`);
                return (
                  <div className="doc-link-row" key={link.id}>
                    <div>
                      <span className="doc-type">{linkEntityLabel[link.entity_type] ?? link.entity_type} · {linkRoleLabel[link.link_role] ?? link.link_role}</span>
                      {target?.href ? <Link href={target.href}><strong>{target.label}</strong></Link> : <strong>{target?.label ?? "—"}</strong>}
                      <small>Связь добавил {one(link.creator)?.full_name ?? "—"} · {formatDateTime(link.created_at)}</small>
                    </div>
                    {canEdit && (
                      <form action={removeDocumentLinkAction}>
                        <input type="hidden" name="document_id" value={doc.id} />
                        <input type="hidden" name="link_id" value={link.id} />
                        <PendingSubmitButton pendingText="Выполняем…" className="ghost compact" type="submit">Снять связь</PendingSubmitButton>
                      </form>
                    )}
                  </div>
                );
              })}
              {!activeLinks.length && <div className="empty-state">Документ не связан ни с одним объектом.</div>}
            </div>
            {canEdit && linkOptions.length > 0 && (
              <form action={addDocumentLinkAction} className="doc-subform">
                <input type="hidden" name="document_id" value={doc.id} />
                <label>Объект<select name="link" required defaultValue="">
                  <option value="" disabled>Выберите объект</option>
                  {linkOptions.map((group) => (
                    <optgroup label={group.label} key={group.entityType}>
                      {group.options.map((option) => <option value={option.value} key={option.value}>{option.label}</option>)}
                    </optgroup>
                  ))}
                </select></label>
                <label>Назначение<select name="link_role" defaultValue="related">
                  {Object.entries(linkRoleLabel).map(([code, label]) => <option value={code} key={code}>{label}</option>)}
                </select></label>
                <PendingSubmitButton pendingText="Выполняем…" className="primary" type="submit">Добавить связь</PendingSubmitButton>
              </form>
            )}
        </Fold>

        {permissions.share_external && !archived && <Fold id="document-client" open={false} defaultOpen={false} title="Доступ клиента" summary={doc.visibility === "shared_with_counterparty" ? "открыт клиенту" : "видит только ARSEO"}>
            {canOfferExternalShare ? <form action={setDocumentExternalAccessAction} className="doc-subform">
              <input type="hidden" name="document_id" value={doc.id} />
              <input type="hidden" name="shared" value="true" />
              <label>Клиент<select name="counterparty_id" required defaultValue={doc.counterparty_id ?? ""}><option value="" disabled>Выберите клиента</option>{(customers ?? []).map((customer) => <option key={customer.id} value={customer.id}>{customer.legal_name}</option>)}</select></label>
              <PendingSubmitButton pendingText="Выполняем…" className="primary" type="submit">Открыть клиенту</PendingSubmitButton>
            </form> : <div className="setup-notice">Это внутренний загруженный документ или документ с ценами. Внешним пользователям его открыть нельзя.</div>}
            {doc.visibility === "shared_with_counterparty" && <form action={setDocumentExternalAccessAction} className="inline-form"><input type="hidden" name="document_id" value={doc.id} /><input type="hidden" name="shared" value="false" /><PendingSubmitButton pendingText="Выполняем…" className="ghost danger-text" type="submit">Закрыть внешний доступ</PendingSubmitButton></form>}
            <p className="form-help">Опубликовать можно только связанную с выбранным клиентом текущую версию безопасного документа без цен. Изменение записывается в журнал действий.</p>
        </Fold>}

        <Fold id="document-history" open={false} defaultOpen={false} title="История файла" summary={`версий: ${versions?.length ?? 0} · загрузил ${uploader?.full_name ?? "—"}, ${formatDateTime(doc.created_at)}`}>
          <div className="doc-version-list">
            {(versions ?? []).map((version) => <div className={`doc-version-row${version.is_current ? " is-current" : ""}`} key={version.id}>
              <span className="stage-number">v{version.version_number}</span>
              <div><strong>{version.original_filename}</strong><small>{formatFileSize(version.file_size_bytes)} · {version.comment || "Без комментария"}</small></div>
              <div><strong>{one(version.uploader as Named)?.full_name ?? "—"}</strong><small>{formatDateTime(version.uploaded_at)}</small></div>
              <div className="doc-version-actions">{version.is_current && <span className="doc-badge doc-status-approved">Актуальная</span>}
                <a className="ghost button-link compact" href={`/documents/${doc.id}/download?version=${version.id}`}>Скачать</a></div>
            </div>)}
          </div>
        </Fold>

        {permissions.archive && !archived && <Fold id="document-archive" open={false} defaultOpen={false} title="Перенести в архив" summary="документ не удаляется">
          <p className="form-help">Файлы, версии, связи и история остаются доступны для просмотра. Изменять архивный документ нельзя.</p>
          <form action={archiveDocumentAction} className="doc-subform doc-archive-form">
            <input type="hidden" name="document_id" value={doc.id} />
            <label>Причина<input name="reason" required minLength={3} maxLength={500} placeholder="Например: заменён новым документом" /></label>
            <PendingSubmitButton pendingText="Выполняем…" className="ghost danger-text" type="submit">В архив</PendingSubmitButton>
          </form>
        </Fold>}
      </section>
    </main>
  );
}
