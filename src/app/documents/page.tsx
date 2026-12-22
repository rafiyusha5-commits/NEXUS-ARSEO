import Link from "next/link";
import { AppSidebar } from "@/components/app-sidebar";
import { BulkDocumentUpload } from "@/components/documents/bulk-document-upload";
import { DocumentDrawer } from "@/components/documents/document-drawer";
import { DocumentMenu } from "@/components/documents/document-menu";
import { DocumentRows, DocumentTodoListView } from "@/components/documents/document-todo-list";
import { RegisterAnchor } from "@/components/documents/legacy-document-anchors";
import { WorkflowHelp } from "@/components/workflow-help";
import { requirePageUser } from "@/lib/auth/access";
import { JOURNAL_LIMIT, journalIndex, journalObjectList, journalSearch, linkKey } from "@/lib/documents/journal";
import { loadJournal } from "@/lib/documents/journal-load";
import { linkEntityLabel } from "@/lib/documents/labels.ts";
import { loadLinkOptions } from "@/lib/documents/link-objects.ts";
import { DOCUMENT_STATUSES, LINK_ENTITY_TYPES, isUuid, parseLinkValue, todayIso } from "@/lib/documents/rules.ts";
import { loadDocumentPermissions } from "@/lib/documents/supabase-gateway.ts";
import { documentsCount } from "@/lib/documents/todo-list";
import { loadPermissions } from "@/lib/permissions";

type SearchParams = {
  q?: string; view?: string; object?: string; archive?: string;
  /** «+ Добавить»; `link` and `doc_type` — for what and of what kind. */ panel?: string; link?: string; doc_type?: string;
  /** Filters of the journal before 22.12.2026: links with them still work. */ type?: string; status?: string; entity?: string; expiring?: string;
  error?: string; success?: string;
};

// The common journal (owner decision 22.12.2026, docs/superpowers/specs/2026-12-22-documents-todo-list-design.md):
// a search and shelves — documents lie where they belong. Before: four counters, six filters, 200 rows and two forms.
export default async function DocumentsPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const params = await searchParams;
  const { profile, roles, supabase } = await requirePageUser();
  const permissions = await loadDocumentPermissions(supabase);
  const today = todayIso();
  const archive = params.archive === "only" ? "only" : params.archive === "all" ? "all" : "active";
  const adding = permissions.create && (params.panel === "upload" || Boolean(params.link || params.doc_type));
  const [journal, rights, types, linkOptions] = await Promise.all([
    permissions.view ? loadJournal(supabase, archive) : null,
    adding ? loadPermissions(supabase, ["source_documents.extract"] as const) : null,
    adding ? supabase.from("document_types").select("id,code,name_ru,category").eq("is_active", true).order("sort_order") : null,
    adding ? loadLinkOptions(supabase) : [],
  ]);

  const query = (params.q ?? "").trim().slice(0, 100);
  const filter = {
    query, typeId: isUuid(params.type) ? params.type : undefined, expiring: params.expiring === "1",
    status: (DOCUMENT_STATUSES as readonly string[]).includes(params.status ?? "") ? params.status : undefined,
    entity: (LINK_ENTITY_TYPES as readonly string[]).includes(params.entity ?? "") ? params.entity : undefined,
  };
  const chosen = parseLinkValue(params.object ?? "");
  const object = chosen && linkKey({ type: chosen.entity_type, id: chosen.entity_id });
  const searching = Boolean(query || filter.typeId || filter.expiring || filter.status || filter.entity || archive !== "active");
  const attention = params.view === "attention";

  const kept = new URLSearchParams(Object.entries({ q: query, view: params.view, object: params.object, archive: params.archive, type: params.type, status: params.status, entity: params.entity, expiring: params.expiring })
    .filter((entry): entry is [string, string] => Boolean(entry[1])));
  const here = `/documents${kept.size ? `?${kept}` : ""}`;
  const addHref = `/documents?${new URLSearchParams([...kept, ["panel", "upload"], ...(object ? [["link", params.object!]] : [])])}`;

  const documents = journal?.documents ?? [];
  const index = journal && !object && !searching ? journalIndex(documents, journal.objects, today) : null;
  const found = journal && !object && searching ? journalSearch(documents, filter, journal.objects, today) : null;
  const place = object ? journal?.objects.get(object) : undefined;
  const sections = index?.sections.map(section => ({ ...section, rows: attention ? section.rows.filter(row => row.mark !== "ok") : section.rows })).filter(section => section.rows.length) ?? [];
  const link = parseLinkValue(params.link ?? "");

  return (
    <main className="app-shell">
      <AppSidebar profile={profile} roles={roles} active="documents"/>
      <section className="workspace admin-workspace">
        <header className="topbar">
          <div><p className="eyebrow">{index ? documentsCount(index.documents) : "Документооборот"}</p><h1>Документы</h1></div>
          <div className="topbar-actions todo-menus">
            {permissions.create && <Link className="primary button-link" href={addHref} prefetch={false} scroll={false}>+ Добавить</Link>}
            {permissions.view && <DocumentMenu label="⋯" name="Другие действия с документами" className="ghost todo-more">
              {archive === "only" ? <Link href="/documents" prefetch={false}>Вернуться к действующим</Link> : <Link href="/documents?archive=only" prefetch={false}>Архив документов</Link>}
            </DocumentMenu>}
          </div>
        </header>
        <WorkflowHelp section="documents"/>
        <RegisterAnchor href={addHref}/>
        {!adding && params.error && <div className="login-error admin-message">{params.error}</div>}
        {!adding && params.success && <div className="login-success admin-message" role="status">{params.success}</div>}

        {!permissions.view && <section className="panel admin-section"><div className="empty-state">
          {permissions.create ? "Вы можете загружать документы. Чтобы видеть журнал, попросите у администратора право «Документы: просмотр»." : "У вас нет доступа к документам. Обратитесь к администратору Nexus, чтобы получить право «Документы: просмотр»."}</div></section>}
        {permissions.view && !journal && <div className="login-error admin-message">Не удалось загрузить журнал документов. Обновите страницу. Если ошибка повторится, сообщите администратору.</div>}

        {journal && <div className="todo-docs">
          <form className="journal-find" role="search" action="/documents">
            <input key={query} type="search" className="todo-find" name="q" defaultValue={query} aria-label="Найти документ" placeholder="Название, номер, поставка или покупатель"/>
            {archive !== "active" && <input type="hidden" name="archive" value={archive}/>}
            <button className="secondary" type="submit">Найти</button>
          </form>

          {index && <nav className="journal-views" aria-label="Что показать">
            <Link href="/documents" aria-current={attention ? undefined : "page"} prefetch={false}>Все</Link>
            <Link href="/documents?view=attention" aria-current={attention ? "page" : undefined} prefetch={false}>Требуют внимания: {index.attention}</Link>
          </nav>}
          {sections.map(section => <details className="todo-list journal-shelf" key={`${section.name}|${attention}`} open={attention || index?.sections.length === 1}>
            <summary className="todo-fold"><span>{section.name}</span><span>{section.rows.length}</span></summary>
            <DocumentRows items={section.rows}/>
          </details>)}
          {index && !index.documents && <p className="todo-done">Документов пока нет. Загрузите первый кнопкой «+ Добавить».</p>}
          {index && index.documents > 0 && attention && !index.attention && <p className="todo-done">Всё в порядке: ничего делать не нужно</p>}

          {found && <>
            <p className="journal-found" role="status"><span>{archive === "only" ? "Архив. " : ""}{found.found ? `Найдено: ${documentsCount(found.found)}` : query ? `По запросу «${query}» ничего не найдено` : "Документов нет"}
              {found.found > JOURNAL_LIMIT && `, показаны последние ${JOURNAL_LIMIT}. Уточните запрос`}</span><Link className="text-button" href="/documents" prefetch={false}>Показать все документы</Link></p>
            {found.items.length > 0 && <div className="todo-list"><DocumentRows items={found.items}/></div>}
          </>}

          {object && <>
            <p className="journal-found"><Link className="text-button" href="/documents" prefetch={false}>← Все документы</Link>
              {place?.href && <Link className="text-button" href={place.href} prefetch={false}>Открыть карточку: {linkEntityLabel[chosen.entity_type]?.toLowerCase()}</Link>}</p>
            <h2 className="journal-object">{place?.label ?? linkEntityLabel[chosen.entity_type]}</h2>
            <DocumentTodoListView list={journalObjectList(documents, object, journal.objects, today)} scope="здесь" shown={here}/>
          </>}
        </div>}

        {adding && <DocumentDrawer title="Загрузить файлы" subtitle="Номер, дату и срок можно заполнить потом: в документе по ✎" closeHref={here}>
          {params.error && <div className="login-error admin-message">{params.error}</div>}
          <BulkDocumentUpload key={params.link ?? ""} objects={linkOptions} canExtract={rights?.["source_documents.extract"]} primaryLink={link ? `${link.entity_type}:${link.entity_id}` : undefined}
            initialTypeId={isUuid(params.doc_type) ? params.doc_type : undefined}
            types={(types?.data ?? []).map(type => ({ id: type.id, code: type.code, name: type.name_ru, category: type.category }))}/>
        </DocumentDrawer>}
      </section>
    </main>
  );
}
