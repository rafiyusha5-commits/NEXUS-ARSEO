import Link from "next/link";
import type { ReactNode } from "react";
import { requireUser } from "@/lib/auth/access";
import { documentStatusLabel, formatDate } from "@/lib/documents/labels.ts";
import {
  type DocumentRequirement,
  applicableRequirements,
  documentExpiry,
  isUuid,
  todayIso,
} from "@/lib/documents/rules.ts";
import { loadDocumentPermissions } from "@/lib/documents/supabase-gateway.ts";
import { shipmentDriveGateway } from "@/lib/google/shipment-gateway";
import { kitJournal, typeTag, type KitDocument, type KitLine, type KitRequirement } from "@/lib/documents/overview";
import { pagesText } from "@/lib/documents/split-plan";
import { loadPermissions } from "@/lib/permissions";
import { autofillFieldNames } from "@/lib/documents/autofill";
import { SearchableDocumentGroups, type SearchableRow } from "./document-search";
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
  type: { name_ru: string; code: string } | { name_ru: string; code: string }[] | null;
};

type RequirementRow = DocumentRequirement & {
  type: { name_ru: string } | { name_ru: string }[] | null;
  stage: { name: Record<string, string>; sequence_order: number } | { name: Record<string, string>; sequence_order: number }[] | null;
};

const one = <T,>(value: T | T[] | null | undefined) => (Array.isArray(value) ? value[0] : value ?? undefined);
const documentsWord = (n: number) => {
  const a = n % 10, b = n % 100;
  return a === 1 && b !== 11 ? "документ" : a >= 2 && a <= 4 && (b < 12 || b > 14) ? "документа" : "документов";
};
const OTHER = "Прочие документы";
/** Types whose document moves the stages of a vehicle (private.document_stage_target, 202612200100). */
const VEHICLE_STAGE_TYPES = new Set(["cmr", "customs_declaration"]);

// The documents of a shipment as one table, like the documents of a receipt in 1C (owner request 17.12.2026): a line
// per required document type — per vehicle where the rule asks for it per vehicle — with its number, date and status,
// a missing one with «Загрузить», then the other documents. ✎ opens the file, its card and the actions under the line.
// Self-contained: loads its own data with the user's session.
export async function ShipmentDocumentsPanel({ shipmentId, reviews, fold }: {
  shipmentId: string;
  /** By document version: the row of its reading in «Распознавание» (the «Поля» link) and whether it is a packing list. */
  reviews?: ReadonlyMap<string, { anchor: string; isPackingList: boolean }>;
  fold?: TabFoldState;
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
    supabase.from("shipments").select("type,process_template_id,route_id,leading_stage:shipment_stages!shipments_leading_stage_id_fkey(sequence_order)").eq("id", shipmentId).maybeSingle(),
    supabase.from("shipment_transports").select("id,sequence_no,status").eq("shipment_id", shipmentId),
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
      .select("entity_type, entity_id, document:documents(id, document_type_id, document_number, title, document_date, valid_until, status, archived_at, current_version, type:document_types(name_ru,code), versions:document_versions!document_versions_document_id_fkey(id,version_number,is_current,original_filename,mime_type))")
      .is("removed_at", null)
      .eq("document.versions.is_current", true)
      .or(linkFilter),
    supabase
      .from("document_requirements")
      .select("id, document_type_id, applies_to, shipment_type, process_template_id, route_id, is_mandatory, is_active, due_description, type:document_types(name_ru), stage:shipment_stages(name,sequence_order)")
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

  const documentsById = new Map<string, { document: LinkedDocument; transportIds: string[]; onShipment: boolean }>();
  for (const row of (linksResult.data ?? []) as unknown as { entity_type: string; entity_id: string; document: LinkedDocument | LinkedDocument[] | null }[]) {
    const document = one(row.document);
    if (!document || document.archived_at) continue;
    const entry = documentsById.get(document.id) ?? { document, transportIds: [], onShipment: false };
    if (row.entity_type === "shipment_transport") entry.transportIds.push(row.entity_id);
    else entry.onShipment = true;
    documentsById.set(document.id, entry);
  }
  const documents = [...documentsById.values()];
  // Fields Nexus filled from the document itself (202612130100), until an employee checks them. Before the migration
  // the column does not exist: no marks, the list works as before.
  const { data: autofillRows } = documents.length
    ? await supabase.from("documents").select("id,autofill").in("id", documents.map(({ document }) => document.id))
    : { data: [] };
  const autofilled = new Map((autofillRows ?? []).map(row => [row.id as string, autofillFieldNames(row.autofill)]));

  const rules: KitRequirement[] = shipment
    ? applicableRequirements((requirementsResult.data ?? []) as unknown as RequirementRow[], {
        type: shipment.type as string,
        process_template_id: shipment.process_template_id as string | null,
        route_id: shipment.route_id as string | null,
      }, { withVehicles: true }).map(rule => {
        const stage = one(rule.stage);
        return { typeId: rule.document_type_id, typeName: one(rule.type)?.name_ru ?? "Документ", mandatory: rule.is_mandatory,
          stageName: stage?.name?.ru ?? null, stageOrder: stage?.sequence_order ?? null, perVehicle: rule.applies_to === "shipment_transport" };
      })
    : [];
  const vehicles = (transports ?? []).filter(transport => transport.status !== "cancelled").map(transport => ({ id: transport.id as string, sequenceNo: transport.sequence_no as number }));
  const currentOrder = one(shipment?.leading_stage as unknown as { sequence_order: number } | { sequence_order: number }[] | null)?.sequence_order ?? 1;
  const kit = kitJournal(rules, documents.map(({ document, transportIds, onShipment }): KitDocument => ({ id: document.id, typeId: document.document_type_id,
    status: document.status, transportIds, onShipment })), vehicles, currentOrder);
  const today = todayIso();
  // The Drive subfolder a document came from is shown under its line.
  let folderOf = new Map<string, string>();
  try {
    const db = await shipmentDriveGateway(supabase);
    const files = await db.from("shipment_drive_files").select("imported_document_id,path").eq("shipment_id", shipmentId).not("imported_document_id", "is", null).limit(1000);
    if (!files.error) folderOf = new Map((files.data ?? []).map(file => [file.imported_document_id as string, String(file.path)]));
  } catch { /* without the Drive connection the folder is not shown */ }

  const documentRow = (id: string, line?: KitLine): SearchableRow | null => {
    const entry = documentsById.get(id);
    if (!entry) return null;
    const { document, transportIds: links, onShipment } = entry;
    const expiry = documentExpiry(document.valid_until, today);
    const file = document.versions.find(version => version.is_current && version.version_number === document.current_version);
    const review = file && reviews?.get(file.id);
    const cardUrl = `/documents/${document.id}`;
    const typeName = review?.isPackingList ? "Упаковочный лист" : one(document.type)?.name_ru ?? "Документ";
    const vehicleNames = vehicles.filter(vehicle => links.includes(vehicle.id)).map(vehicle => `№${vehicle.sequenceNo}`);
    const checked = autofilled.get(document.id) ?? [];
    const path = folderOf.get(document.id);
    const notes = [
      file ? `Файл: ${file.original_filename}${file.version_number > 1 ? ` (версия ${file.version_number})` : ""}` : "Файла нет",
      document.title && document.title !== file?.original_filename ? `Название: ${document.title}` : "",
      vehicleNames.length ? `Машина ${vehicleNames.join(", ")}` : "",
      !line && !onShipment && !vehicleNames.length ? "по перевозке" : "",
      !line && onShipment && vehicles.length > 1 && rules.some(rule => rule.perVehicle && rule.typeId === document.document_type_id)
        ? "привязан ко всей поставке: укажите машину в карточке, чтобы он вошёл в комплект" : "",
      // Stages move by documents (202612200100): a CMR or a declaration of the whole shipment moves the vehicle stages
      // only when the shipment has one vehicle.
      onShipment && !links.length && vehicles.length > 1 && VEHICLE_STAGE_TYPES.has(one(document.type)?.code ?? "")
        ? "привязан ко всей поставке: этапы машин сдвинутся, когда в карточке документа укажете машину" : "",
      path ? `Папка Drive: ${path}` : "Загружен в Nexus вручную",
      file && splitVersions.has(file.id) ? "разделён на отдельные документы" : "",
      partPages.has(document.id) ? `часть общего скана, ${partPages.get(document.id)}` : "",
    ].filter(Boolean);
    return {
      key: `${line?.key ?? "other"}|${document.id}`,
      text: [line?.name, typeName, document.title, document.document_number, file?.original_filename, path].filter(Boolean).join(" "),
      node: (
        <details className="doc-line">
          <summary className="doc-grid" aria-label={`${line?.name ?? typeName}${document.document_number ? ` № ${document.document_number}` : ""}`}>
            <span className="doc-kind">
              <span className="docs-type-tag" aria-hidden="true">{typeTag(typeName)}</span>
              <span><strong>{line?.name ?? typeName}</strong><small>{document.title}</small></span>
            </span>
            <span className="doc-number" data-label="Номер">{document.document_number || "—"}</span>
            <span className="doc-date" data-label="Дата">{document.document_date ? formatDate(document.document_date) : "—"}
              {document.valid_until && <small className={expiry.state === "expired" ? "doc-expired" : undefined}>до {formatDate(document.valid_until)}{expiry.state === "expired" ? " · истёк" : expiry.state === "expiring" ? ` · ${expiry.daysLeft} дн.` : ""}</small>}</span>
            <span className="doc-state">
              {/* No approval step (21.12.2026): a loaded document is ready; only an old rejection is still shown. */}
              {document.status === "rejected"
                ? <span className="doc-badge doc-status-rejected">{documentStatusLabel.rejected}</span>
                : <span className="doc-badge doc-status-approved">✓ Загружен</span>}
              {checked.length > 0 && <span className="doc-autofill-mark" title={`Заполнено по тексту документа: ${checked.join(", ")}. Проверьте и нажмите «Проверено» в карточке.`}>проверьте</span>}
            </span>
            <span className="item-edit" title="Подробнее и действия" aria-label="Подробнее и действия">✎</span>
          </summary>
          <div className="doc-line-panel">
            <p>{notes.join(" · ")}</p>
            <span className="shipment-document-actions doc-compact-actions">
              <Link href={cardUrl}>Открыть карточку</Link>
              {file && <a href={`${cardUrl}/download?version=${file.id}`}>Скачать</a>}
              {file?.mime_type === "application/pdf" && canSplit && permissions.create && !splitVersions.has(file.id) && !partPages.has(document.id)
                && <Link href={`/shipments/${shipmentId}/split/${document.id}`} title="Если в одном файле несколько документов (CMR, инвойс, упаковочный лист)">Разделить</Link>}
              {review?.anchor && <a href={`#${review.anchor}`} title="Прочитанные значения документа в блоке «Распознавание»">Поля</a>}
            </span>
          </div>
        </details>
      ),
    };
  };

  const neededRow = (line: KitLine): SearchableRow => {
    const link = line.transportId ? `shipment_transport:${line.transportId}` : `shipment:${shipmentId}`;
    const mark: ReactNode = line.tone === "now" ? "✗ Нужен сейчас" : line.state;
    return {
      key: line.key,
      text: line.name,
      node: (
        <div className={`doc-line doc-grid doc-needed docs-tone-${line.tone}`}>
          <span className="doc-kind"><span className="docs-type-tag" aria-hidden="true">{typeTag(line.name.split(" · ")[0])}</span><span><strong>{line.name}</strong></span></span>
          <span className="doc-number" data-label="Номер">—</span>
          <span className="doc-date" data-label="Дата">—</span>
          <span className="doc-state"><b>{mark}</b></span>
          <span className="doc-upload">{permissions.create && <Link href={`/documents?link=${link}&doc_type=${line.typeId}#register`}>Загрузить</Link>}</span>
        </div>
      ),
    };
  };

  const groups = [
    ...kit.groups.map(group => {
      const counted = group.lines.filter(line => line.counted);
      const ready = counted.filter(line => line.tone === "ok").length;
      return {
        name: group.stage, open: true,
        summary: counted.length ? `готово ${ready} из ${counted.length}` : "необязательные",
        rows: group.lines.flatMap(line => {
          const present = line.documentIds.map(id => documentRow(id, line)).filter((row): row is SearchableRow => row !== null);
          // A rejected document stays visible, and the line still says what is missing.
          return line.tone === "ok" || line.tone === "wait" ? present : [...present, neededRow(line)];
        }),
      };
    }),
    ...(kit.other.length ? [{
      name: OTHER, open: kit.other.length <= 8, summary: `${kit.other.length} ${documentsWord(kit.other.length)} вне обязательного комплекта`,
      rows: kit.other.map(id => documentRow(id)).filter((row): row is SearchableRow => row !== null),
    }] : []),
  ];
  const summary = [
    kit.total ? `готово ${kit.ready} из ${kit.total}` : "",
    kit.missingNow.length ? `не хватает: ${kit.missingNow.join(", ")}` : "",
    `${documents.length} ${documentsWord(documents.length)}`,
  ].filter(Boolean).join(" · ");

  return (
    <TabFold fold={fold} id="shipdocs.list" title="Документы поставки" summary={summary}
      alert={kit.missingNow.length ? <span className="doc-check-state doc-check-error">нужен сейчас: {kit.missingNow.length}</span> : undefined}>
    <section className="panel admin-section">
      {heading}
      {/* One table (owner request 17.12.2026): the required set by stage, then the other documents. The search at the
          top of the tab filters these lines together with the files of the Drive folder. */}
      <div className="doc-shipment-list doc-journal" id="shipment-document-list">
        {groups.some(group => group.rows.length) && <div className="doc-grid doc-journal-head" aria-hidden="true"><span>Вид документа</span><span>Номер</span><span>Дата</span><span>Статус</span><span/></div>}
        <SearchableDocumentGroups empty={<div className="empty-state">К поставке ещё не привязан ни один документ.</div>} groups={groups}/>
      </div>
    </section>
    </TabFold>
  );
}
