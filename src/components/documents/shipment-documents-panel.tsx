import Link from "next/link";
import { requireUser } from "@/lib/auth/access";
import { documentStatusLabel, formatDate } from "@/lib/documents/labels.ts";
import {
  type DocumentRequirement,
  applicableRequirements,
  documentExpiry,
  isUuid,
  requirementCoverage,
  todayIso,
} from "@/lib/documents/rules.ts";
import { loadDocumentPermissions } from "@/lib/documents/supabase-gateway.ts";
import { shipmentDriveGateway } from "@/lib/google/shipment-gateway";
import { documentFolders, typeTag } from "@/lib/documents/overview";
import { pagesText } from "@/lib/documents/split-plan";
import { loadPermissions } from "@/lib/permissions";
import { autofillFieldNames } from "@/lib/documents/autofill";
import { SearchableDocumentGroups } from "./document-search";
import { TabFold, type TabFoldState } from "./tab-fold";

type LinkedDocument = {
  id: string;
  document_type_id: string;
  document_number: string | null;
  title: string;
  document_date: string | null;
  valid_until: string | null;
  status: string;
  archived_at: string | null;
  current_version: number;
  versions: { id: string; version_number: number; is_current: boolean; original_filename: string; mime_type: string }[];
  type: { name_ru: string } | { name_ru: string }[] | null;
};

type RequirementRow = DocumentRequirement & {
  type: { name_ru: string } | { name_ru: string }[] | null;
  stage: { name: Record<string, string> } | { name: Record<string, string> }[] | null;
};

const one = <T,>(value: T | T[] | null | undefined) => (Array.isArray(value) ? value[0] : value ?? undefined);
const documentsWord = (n: number) => {
  const a = n % 10, b = n % 100;
  return a === 1 && b !== 11 ? "документ" : a >= 2 && a <= 4 && (b < 12 || b > 14) ? "документа" : "документов";
};

// Self-contained block for the shipment page: loads its own data with the user's
// session, so the shipment page only needs to render <ShipmentDocumentsPanel />.
export async function ShipmentDocumentsPanel({ shipmentId, reviews, hideMissing = false, fold }: {
  shipmentId: string;
  /** By document version: the row of its reading in «Распознавание» (the «Поля» link) and whether it is a packing list. */
  reviews?: ReadonlyMap<string, { anchor: string; isPackingList: boolean }>;
  fold?: TabFoldState;
  /** The overview at the top of the tab already lists missing documents by stage. */
  hideMissing?: boolean;
}) {
  if (!isUuid(shipmentId)) return null;
  // The render's own client (requireUser is memoized per render): permissions the page already asked for are
  // answered without another round trip (src/lib/permissions.ts).
  const { supabase } = await requireUser();
  // The shipment and its vehicles are read together with the permissions (RLS limits both); they are used only with
  // the right to view documents.
  const [permissions, { "source_documents.extract": canSplit }, { data: shipment }, { data: transports }, { data: splitRows }] = await Promise.all([
    loadDocumentPermissions(supabase),
    loadPermissions(supabase, ["source_documents.extract"] as const),
    supabase.from("shipments").select("type, process_template_id, route_id").eq("id", shipmentId).maybeSingle(),
    supabase.from("shipment_transports").select("id").eq("shipment_id", shipmentId),
    // Scans split into their documents (202612090200). Before the migration the query fails and nothing is marked.
    supabase.from("document_splits").select("source_version_id,part_document_id,first_page,last_page").eq("shipment_id", shipmentId).limit(1000),
  ]);
  const splitVersions = new Set((splitRows ?? []).map(row => row.source_version_id as string));
  const partPages = new Map((splitRows ?? []).map(row => [row.part_document_id as string, pagesText({ first: row.first_page as number, last: row.last_page as number })]));

  const heading = (
    <div className="panel-heading">
      <div><p className="eyebrow">Документооборот</p><h2>Документы поставки</h2></div>
      {permissions.create && (
        <Link className="primary button-link compact" href={`/documents?link=shipment:${shipmentId}#register`}>+ Добавить документ</Link>
      )}
    </div>
  );

  if (!permissions.view) {
    return (
      <section className="panel admin-section">
        {heading}
        <div className="empty-state">Нет права просмотра документов. Обратитесь к администратору.</div>
      </section>
    );
  }

  const transportIds = (transports ?? []).map((transport) => transport.id as string);

  const linkFilter = transportIds.length
    ? `and(entity_type.eq.shipment,entity_id.eq.${shipmentId}),and(entity_type.eq.shipment_transport,entity_id.in.(${transportIds.join(",")}))`
    : `and(entity_type.eq.shipment,entity_id.eq.${shipmentId})`;

  const [linksResult, requirementsResult] = await Promise.all([
    supabase
      .from("document_links")
      .select("entity_type, document:documents(id, document_type_id, document_number, title, document_date, valid_until, status, archived_at, current_version, type:document_types(name_ru), versions:document_versions!document_versions_document_id_fkey(id,version_number,is_current,original_filename,mime_type))")
      .is("removed_at", null)
      .eq("document.versions.is_current", true)
      .or(linkFilter),
    supabase
      .from("document_requirements")
      .select("id, document_type_id, applies_to, shipment_type, process_template_id, route_id, is_mandatory, is_active, due_description, type:document_types(name_ru), stage:shipment_stages(name)")
      .eq("is_active", true),
  ]);

  if (linksResult.error || requirementsResult.error) {
    return (
      <section className="panel admin-section">
        {heading}
        <div className="setup-notice">
          Документы поставки недоступны. Если модуль ещё не подключён, примените миграцию <strong>202609271001_document_management.sql</strong>.
        </div>
      </section>
    );
  }

  const documentsById = new Map<string, { document: LinkedDocument; viaTransport: boolean }>();
  for (const row of (linksResult.data ?? []) as unknown as { entity_type: string; document: LinkedDocument | LinkedDocument[] | null }[]) {
    const document = one(row.document);
    if (!document || document.archived_at) continue;
    const existing = documentsById.get(document.id);
    documentsById.set(document.id, { document, viaTransport: (existing?.viaTransport ?? true) && row.entity_type === "shipment_transport" });
  }
  const documents = [...documentsById.values()];
  // Fields Nexus filled from the document itself (202612130100), until an employee checks them. Before the migration
  // the column does not exist: no marks, the list works as before.
  const { data: autofillRows } = documents.length
    ? await supabase.from("documents").select("id,autofill").in("id", documents.map(({ document }) => document.id))
    : { data: [] };
  const autofilled = new Map((autofillRows ?? []).map(row => [row.id as string, autofillFieldNames(row.autofill)]));

  const requirements = shipment
    ? applicableRequirements((requirementsResult.data ?? []) as unknown as RequirementRow[], {
        type: shipment.type as string,
        process_template_id: shipment.process_template_id as string | null,
        route_id: shipment.route_id as string | null,
      })
    : [];
  const coverage = requirementCoverage(requirements, documents.map(({ document }) => document.document_type_id));
  const missing = coverage.missingMandatory.map((typeId) => {
    const rule = requirements.find((requirement) => requirement.document_type_id === typeId && requirement.is_mandatory)!;
    return { typeId, name: one(rule.type)?.name_ru ?? "Документ", stage: one(rule.stage)?.name?.ru, due: rule.due_description };
  });
  const today = todayIso();
  // Documents are grouped by the Drive subfolder they came from; documents uploaded by hand form their own group.
  let folderOf = new Map<string, string>();
  try {
    const db = await shipmentDriveGateway(supabase);
    const files = await db.from("shipment_drive_files").select("imported_document_id,path").eq("shipment_id", shipmentId).not("imported_document_id", "is", null).limit(1000);
    if (!files.error) folderOf = new Map((files.data ?? []).map(file => [file.imported_document_id as string, String(file.path)]));
  } catch { /* without the Drive connection every document is in one group */ }
  const groups = documentFolders(documents.map(({ document }) => ({ id: document.id, status: document.status, path: folderOf.get(document.id) ?? null })));

  return (
    <TabFold fold={fold} id="shipdocs.list" title="Документы поставки" summary={`${documents.length} ${documentsWord(documents.length)}`}>
    <section className="panel admin-section">
      {heading}

      {!hideMissing && missing.length > 0 && (
        <div className="doc-missing">
          <strong>Не хватает обязательных документов: {missing.length}</strong>
          <ul>
            {missing.map((item) => (
              <li key={item.typeId}>
                <span>{item.name}{item.stage ? ` · этап «${item.stage}»` : ""}{item.due ? ` · ${item.due}` : ""}</span>
                {permissions.create && <Link href={`/documents?link=shipment:${shipmentId}&doc_type=${item.typeId}#register`}>Загрузить</Link>}
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* One compact line per document (owner request 13.12.2026): type, number or title, date, status and actions;
          the search at the top of the tab filters these lines together with the files of the Drive folder. */}
      <div className="doc-shipment-list" id="shipment-document-list">
        <SearchableDocumentGroups empty={<div className="empty-state">К поставке ещё не привязан ни один документ.</div>} groups={groups.map(group => ({
          name: group.name, summary: group.summary, open: group.open,
          rows: documents.filter(({ document }) => group.ids.includes(document.id)).map(({ document, viaTransport }) => {
            const expiry = documentExpiry(document.valid_until, today);
            const file = document.versions.find(version => version.is_current && version.version_number === document.current_version);
            const review = file && reviews?.get(file.id);
            const cardUrl = `/documents/${document.id}`;
            const typeName = review?.isPackingList ? "Упаковочный лист" : one(document.type)?.name_ru ?? "Документ";
            return {
              key: document.id,
              text: [typeName, document.title, document.document_number, file?.original_filename].filter(Boolean).join(" "),
              node: (
                <article className="doc-shipment-row doc-compact-row" id={`shipment-document-${document.id}`} aria-label={document.title}>
                  <span className="docs-type-tag" aria-hidden="true">{typeTag(typeName)}</span>
                  <div className="doc-compact-name">
                    <Link href={cardUrl}><strong>{typeName}{document.document_number ? ` № ${document.document_number}` : ""}</strong></Link>
                    {!!autofilled.get(document.id)?.length && <span className="doc-autofill-mark" title={`Заполнено по тексту документа: ${autofilled.get(document.id)?.join(", ")}. Проверьте и нажмите «Проверено» в карточке.`}>проверьте</span>}
                    <small>{file ? file.original_filename : document.title}{viaTransport ? " · по перевозке" : ""}{file && file.version_number > 1 ? ` · версия ${file.version_number}` : ""}
                      {file && splitVersions.has(file.id) ? " · разделён на отдельные документы" : ""}{partPages.has(document.id) ? ` · часть общего скана, ${partPages.get(document.id)}` : ""}</small>
                  </div>
                  <span className="doc-compact-date" title="Дата документа">{document.document_date ? formatDate(document.document_date) : "без даты"}
                    {document.valid_until && <small>до {formatDate(document.valid_until)}{expiry.state === "expired" ? " · истёк" : expiry.state === "expiring" ? ` · ${expiry.daysLeft} дн.` : ""}</small>}</span>
                  <span className={`doc-badge doc-status-${document.status}`}>{documentStatusLabel[document.status] ?? document.status}</span>
                  <span className="shipment-document-actions doc-compact-actions">
                    <Link href={cardUrl}>Открыть</Link>
                    {file ? <a href={`${cardUrl}/download?version=${file.id}`}>Скачать</a> : <span className="form-help">Нет файла</span>}
                    {file?.mime_type === "application/pdf" && canSplit && permissions.create && !splitVersions.has(file.id) && !partPages.has(document.id)
                      && <Link href={`/shipments/${shipmentId}/split/${document.id}`} title="Если в одном файле несколько документов (CMR, инвойс, упаковочный лист)">Разделить</Link>}
                    {review?.anchor && <a href={`#${review.anchor}`} title="Прочитанные значения документа в блоке «Распознавание»">Поля</a>}
                  </span>
                </article>
              ),
            };
          }),
        }))}/>
      </div>
    </section>
    </TabFold>
  );
}
