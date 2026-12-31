import Link from "next/link";
import type { ReactNode } from "react";
import { archiveDocumentAction } from "@/app/documents/actions";
import { extractShipmentSourcesAction } from "@/app/shipments/source-document-actions";
import { PendingSubmitButton } from "@/components/pending-submit-button";
import { requireUser } from "@/lib/auth/access";
import { isUuid } from "@/lib/documents/rules";
import { loadShipmentDocuments } from "@/lib/documents/shipment-list";
import { nextToCheck, plural } from "@/lib/documents/todo-list";
import type { buildShipmentDocumentReadiness } from "@/lib/templates/readiness";
import { AutoExtractAfterImport } from "./auto-extract-after-import";
import { BulkDocumentUpload } from "./bulk-document-upload";
import { DocumentDrawer } from "./document-drawer";
import { DocumentMenu } from "./document-menu";
import { DocumentTodoListView } from "./document-todo-list";
import { LegacyDocumentAnchors } from "./legacy-document-anchors";
import { ShipmentDocumentCheckPanel } from "./shipment-document-check-panel";
import { ShipmentDocumentView } from "./shipment-document-view";
import { ShipmentDriveFolderPanel } from "./shipment-drive-folder-panel";

type Notice = { kind: "error" | "success"; message: string };
export type DocumentsTabQuery = { doc?: string; deleted?: string; panel?: string; type?: string; vehicle?: string; edit?: string; extract?: string;
  error?: string; success?: string; source_error?: string; source_success?: string; check_error?: string; check_success?: string };

const notice = (error?: string, success?: string): Notice | undefined => (error ? { kind: "error", message: error } : success ? { kind: "success", message: success } : undefined);
const NoticeLine = ({ value }: { value?: Notice }) => value ? <div className={value.kind === "error" ? "login-error admin-message" : "login-success admin-message"} role="status">{value.message}</div> : null;

// «Документы» of a shipment (owner decision 22.12.2026, docs/superpowers/specs/2026-12-22-documents-todo-list-design.md):
// what is left to do, everything else folded as ready, and one document — or one step of adding documents — open on
// the right. The blocks of the former long page are the same components, shown one at a time.
export async function ShipmentDocumentsTab({ shipmentId, query, templates, readiness }: {
  shipmentId: string; query: DocumentsTabQuery;
  /** «Создать по шаблону», when the employee may and there is a template. */ templates?: ReactNode;
  readiness?: ReturnType<typeof buildShipmentDocumentReadiness> | null;
}) {
  const { supabase } = await requireUser();
  const data = await loadShipmentDocuments(supabase, shipmentId);
  const general = notice(query.source_error ?? query.error, query.source_success ?? query.success);
  const checked = notice(query.check_error, query.check_success);
  if (data.state !== "ready") return <><NoticeLine value={general ?? checked}/><section className="panel admin-section"><h2>Документы</h2><p className="empty-state">
    {data.state === "denied" ? "Нет права просмотра документов. Обратитесь к администратору." : "Не удалось загрузить документы поставки. Обновите страницу. Если ошибка повторится, сообщите администратору номер поставки."}</p></section></>;

  const tab = `/shipments/${shipmentId}?tab=documents`;
  const { list, documents, findings, vehicles } = data;
  const opened = query.doc ? documents.get(query.doc) : undefined;
  const panel = opened ? undefined : query.panel;
  const errors = findings.filter(finding => finding.severity === "error").length;
  const vehicle = vehicles.find(item => item.id === query.vehicle);
  const typeName = query.type ? data.types.get(query.type) : undefined;
  const { data: uploadTypes } = panel === "upload" && data.canUpload
    ? await supabase.from("document_types").select("id,code,name_ru,category").eq("is_active", true).order("sort_order") : { data: [] };

  let drawer: { title: string; subtitle?: ReactNode; body: ReactNode } | null = null;
  if (opened) drawer = {
    title: opened.typeName,
    subtitle: [opened.vehicles.length ? `Машина ${opened.vehicles.map(number => `№${number}`).join(", ")}` : "", opened.number ? `№ ${opened.number}` : "", opened.rejected ? "отклонён" : ""].filter(Boolean).join(" · ") || opened.title,
    body: <ShipmentDocumentView key={opened.id} shipmentId={shipmentId} document={opened} findings={findings} next={nextToCheck(list, opened.id)} readiness={readiness}
      canUpdate={data.canUpdate} canDelete={data.canDelete} canSplit={data.canUpload && data.canExtract} editing={query.edit === "requisites"}/>,
  };
  else if (panel === "upload" && data.canUpload) drawer = {
    title: typeName ? `Загрузить: ${typeName}` : "Загрузить файлы", subtitle: vehicle && `Машина №${vehicle.sequenceNo}`,
    body: <BulkDocumentUpload key={`${query.type}|${query.vehicle}`} types={(uploadTypes ?? []).map(type => ({ id: type.id, code: type.code, name: type.name_ru, category: type.category }))}
      primaryLink={`shipment:${shipmentId}`} autoExtractShipmentId={data.canExtract ? shipmentId : undefined} initialTypeId={typeName ? query.type : undefined} initialTransportId={vehicle?.id}
      transports={vehicles.map(item => ({ id: item.id, label: `Машина №${item.sequenceNo}` }))}/>,
  };
  else if (panel === "drive" && data.canSeeDrive) drawer = { title: "Из папки Google Drive", body: <ShipmentDriveFolderPanel shipmentId={shipmentId}/> };
  else if (panel === "check") drawer = { title: "Замечания Nexus", body: <ShipmentDocumentCheckPanel shipmentId={shipmentId} notice={checked}/> };
  else if (panel === "templates" && templates) drawer = { title: "Создать по шаблону", body: templates };

  return <>
    <LegacyDocumentAnchors tabHref={tab} readings={data.readings}/>
    {query.extract === "1" && data.canExtract && <AutoExtractAfterImport shipmentId={shipmentId}/>}
    <DocumentTodoListView list={list} scope="в поставке" shown={`${query.doc ?? ""}|${query.panel ?? ""}|${query.type ?? ""}|${query.vehicle ?? ""}`}
      remove={data.canDelete ? { action: archiveDocumentAction, shipmentId, elsewhere: data.elsewhere } : undefined}
      empty="К поставке ещё не привязан ни один документ." notice={drawer ? undefined : <><NoticeLine value={general ?? checked}/>
        {query.deleted && isUuid(query.deleted) && <p className="form-help">Удалили не тот документ? <Link prefetch={false} href={`/documents/${query.deleted}`}>Откройте его и нажмите «Вернуть документ»</Link>.</p>}
        {query.doc && <p className="login-error">Этого документа нет в поставке: он удалён или отвязан.{isUuid(query.doc) && <> <Link prefetch={false} href={`/documents/${query.doc}`}>Открыть карточку документа</Link></>}</p>}
        {data.checkFailed && <p className="login-error">Проверка документов сейчас недоступна: замечания не показаны. Обновите страницу.</p>}</>}
      menus={<>
        {(data.canUpload || data.canImport) && <DocumentMenu label="+ Добавить" className="primary">
          {data.canUpload && <Link prefetch={false} scroll={false} href={`${tab}&panel=upload`}>Файлы с компьютера</Link>}
          {data.canImport && <Link prefetch={false} scroll={false} href={`${tab}&panel=drive`}>Из папки Google Drive{data.driveNew > 0 && <small>{data.driveNew} {plural(data.driveNew, "новый файл", "новых файла", "новых файлов")}</small>}</Link>}
          {templates && <Link prefetch={false} scroll={false} href={`${tab}&panel=templates`}>Создать по шаблону</Link>}
        </DocumentMenu>}
        <DocumentMenu label="⋯" name="Другие действия с документами" className="ghost todo-more">
          <Link prefetch={false} href={`/shipments/${shipmentId}/reconcile`}>Сверка поставки<small>где документы расходятся между собой</small></Link>
          <Link prefetch={false} scroll={false} href={`${tab}&panel=check`}>Замечания Nexus{errors + list.warnings > 0 && `: ${errors + list.warnings}`}<small>{errors ? `ошибок ${errors}, предупреждений ${list.warnings}` : list.warnings ? `предупреждений ${list.warnings}` : "замечаний нет"}</small></Link>
          {data.workbook && <Link prefetch={false} href={`/shipments/${shipmentId}/workbook`}>Сверка с «Вн расчетами»</Link>}
          {data.canSeeDrive && !data.canImport && <Link prefetch={false} scroll={false} href={`${tab}&panel=drive`}>Папка Google Drive</Link>}
          {data.canExtract && <form action={extractShipmentSourcesAction} id="recognise-documents"><input type="hidden" name="shipment_id" value={shipmentId}/>
            <PendingSubmitButton pendingText="Распознаём…">Распознать и сверить</PendingSubmitButton></form>}
        </DocumentMenu>
      </>}/>
    {drawer && <DocumentDrawer title={drawer.title} subtitle={drawer.subtitle || undefined} closeHref={tab}>
      {panel === "check" ? <NoticeLine value={general}/> : <NoticeLine value={general ?? checked}/>}{drawer.body}
    </DocumentDrawer>}
  </>;
}
