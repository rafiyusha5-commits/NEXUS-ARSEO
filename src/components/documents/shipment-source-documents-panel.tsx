import Link from "next/link";
import type { ReactNode } from "react";
import { localizedName } from "@/lib/documents/labels";
import { CustomsMatchForm } from "./customs-match-form";
import { mappedEvidence, type CustomsMatch } from "@/lib/document-extraction/customs-matches";
import { SourceTransportContext } from "./source-transport-context";
import { ProcessingStatus } from "./processing-status";
import { loadProcessingClock } from "@/lib/documents/processing-clock";
import { CustomsEvidence } from "./customs-evidence";
import { comparisonItems, comparisonSources } from "@/lib/document-extraction/comparison-scope";
import { ReceivingLotsTable } from "./receiving-lots-table";
import { SupplierEvidence } from "./supplier-evidence";
import { CustomsReviewForm } from "./customs-review-form";
import { CustomsRevisionForm } from "./customs-revision-form";
import { isPackingEvidence } from "@/lib/document-extraction/packing-evidence";
import type { buildShipmentDocumentReadiness } from "@/lib/templates/readiness";
import { confirmedCommoditySource, currentCommoditySource, isCommodityInvoice } from "@/lib/document-extraction/commodity-evidence";
import { requireUser } from "@/lib/auth/access";
import { loadPermissions } from "@/lib/permissions";
import { assignSourceTransportAction, confirmShipmentSourceAction, extractShipmentSourcesAction, retryShipmentSourceOcrAction } from "@/app/shipments/source-document-actions";
import { describeTransport } from "@/lib/shipments/transport-form";
import { recognizedFieldCount, VEHICLE_SCOPED_FIELDS } from "@/lib/document-extraction/rules";
import { describeOcrConfig, loadDocumentReaderConfig, loadOcrConfig } from "@/lib/ocr/config";
import { LOW_CONFIDENCE } from "@/lib/ocr/recognize";
import { BulkDocumentUpload } from "./bulk-document-upload";
import { hasReviewTables, reviewDefinitions } from "@/lib/document-extraction/review-definitions";
import { withFiledKind } from "@/lib/document-extraction/filed-kind";
import { PendingSubmitButton } from "@/components/pending-submit-button";
import { DocumentQuantitiesForm, type QuantityFormItem, type QuantityHistoryRow } from "./document-quantities-form";
import { QUANTITY_SOURCE_KINDS, type DocumentLine } from "@/lib/shipments/document-quantities";
import { readerModelsLabel } from "@/lib/ocr/reader-label";
import { ReviewFields } from "./review-fields";

const statusLabel: Record<string, string> = {
  pending: "Ожидается результат", extracted: "Готово к проверке", needs_review: "Нужна проверка",
  confirmed: "Подтверждено", failed: "Не прочитано", superseded: "Устарело",
};
const sourceLabel: Record<string, string> = {
  invoice: "Инвойс", specification: "Спецификация", contract: "Договор",
  transport_order: "Договор-заявка", vehicle_document: "Документы автомобиля",
  driver_document: "Документы водителя", waybill: "Накладная", other: "Прочий источник",
};

/** One document in its panel over the list (22.12.2026): the same reading, checks and forms, without the other files. */
export type OpenedDocument = {
  documentId: string;
  /** The document «Всё верно» opens next. */
  next: string | null;
  /** The card has fields Nexus filled in: «Всё верно» confirms them too. */
  autofilled: boolean;
  /** No error of the check at this document: writing its values to the card is offered already ticked. */
  clean: boolean;
};

export async function ShipmentSourceDocumentsPanel({ shipmentId, notice, readiness, workspace = false, only }: { shipmentId: string; workspace?: boolean; notice?: { kind: "error" | "success"; message: string }; readiness?: ReturnType<typeof buildShipmentDocumentReadiness> | null; only?: OpenedDocument }) {
  // The render's own client (requireUser is memoized per render): permissions the page already asked for are
  // answered without another round trip (src/lib/permissions.ts).
  const { supabase } = await requireUser();
  const serverNow = await loadProcessingClock();
  const permissions = await loadPermissions(supabase, ["source_documents.extract", "source_documents.review", "documents.create", "documents.view", "shipments.update", "products.view"] as const);
  if (!permissions["documents.view"]) return null;
  // Customs matches depend only on the permission: read together with the rest, not after it. A Supabase query starts
  // only when awaited or then-ed, so Promise.resolve starts it here.
  const matchesRequest=permissions["products.view"] ? Promise.resolve(supabase.from("shipment_customs_matches").select("*,source:shipment_source_extractions!shipment_customs_matches_extraction_id_fkey!inner(shipment_id)",{count:"exact"}).eq("source.shipment_id",shipmentId).order("created_at",{ascending:false}).order("id",{ascending:false})) : Promise.resolve({data:[],error:null,count:0});
  const [{ data, error, count: sourceCount }, { data: types }, { data: transportRows, error: transportsError, count: transportCount }, { data: itemRows, error: itemsError, count: itemCount }, { data: quantityHistory, error: historyError, count: historyCount }, { data: shipmentContext }, { data: contextHistory, error: contextError, count: contextCount }] = await Promise.all([
    supabase.from("shipment_source_extractions")
      .select("id,document_id,document_version_id,shipment_transport_id,source_kind,status,extracted_data,field_evidence,confirmed_data,conflicts,error_message,updated_at,reviewed_at,extraction_method,extractor_version,ocr_provider,ocr_provider_version,ocr_confidence,ocr_page_count,processing_ms,processing_started_at,ocr_lease_until,attempt_count,document:documents(title,original_filename,archived_at,status,current_version,type:document_types(code),versions:document_versions!document_versions_document_id_fkey(id,is_current,version_number),links:document_links(entity_type,entity_id,removed_at))", { count: "exact" })
      .eq("shipment_id", shipmentId).neq("status", "superseded").order("updated_at", { ascending: false }),
    permissions["documents.create"]
      ? supabase.from("document_types").select("id,code,name_ru,category").eq("is_active", true).order("sort_order")
      : Promise.resolve({ data: [] }),
    supabase.from("shipment_transports").select("id,sequence_no,status,vehicle_plate,driver_name", { count: "exact" }).eq("shipment_id", shipmentId).neq("status", "cancelled").order("sequence_no"),
    supabase.from("shipment_items").select("id,product_id,uom,shipment_transport_id,ordered_quantity,confirmed_quantity,shipped_quantity,product:products(internal_sku,name,hs_code)", { count: "exact" }).eq("shipment_id", shipmentId).order("created_at"),
    supabase.from("shipment_item_quantity_confirmations").select("shipment_item_id,extraction_id,field,quantity,confirmed_at", { count: "exact" }).eq("shipment_id", shipmentId).order("confirmed_at", { ascending: false }),
    supabase.from("shipments").select("shipment_number,type,is_locked,status").eq("id", shipmentId).maybeSingle(),
    supabase.from("shipment_source_context_history").select("id,extraction_id,old_transport_id,new_transport_id,reason,changed_at,changed_by,extraction:shipment_source_extractions!inner(shipment_id)", { count: "exact" }).eq("extraction.shipment_id", shipmentId).order("changed_at", { ascending: false }),
  ]);
  const {data:matchRows,error:matchesError,count:matchesCount}=await matchesRequest;
  const matchesComplete=!matchesError && matchesCount===(matchRows??[]).length;
  const matches=(matchesComplete?matchRows:[]) as CustomsMatch[];
  const one = <T,>(value: T | T[] | null) => Array.isArray(value) ? value[0] : value;
  const quantityItems = ((itemRows ?? []) as Array<Omit<QuantityFormItem, "product"> & { product: QuantityFormItem["product"] | QuantityFormItem["product"][] }>)
    .map(item => ({ ...item, product: one(item.product) ?? null }));
  const canApplyQuantities = Boolean(permissions["source_documents.review"] && permissions["shipments.update"]);
  const vehicles = (transportRows ?? []) as Array<{ id: string; sequence_no: number; status: string; vehicle_plate: string | null; driver_name: string | null }>;
  const vehicleById = new Map(vehicles.map(vehicle => [vehicle.id, vehicle]));
  const rows = ((data ?? []) as Array<{
    id: string; document_id: string; document_version_id: string; shipment_transport_id: string | null; source_kind: string; status: string; extracted_data: Record<string, unknown>;field_evidence:Record<string,{confidence?:number}>;confirmed_data:Record<string,unknown>;
    extraction_method: string; extractor_version: string | null; ocr_provider: string | null; ocr_provider_version: string | null; ocr_confidence: number | null; ocr_page_count: number | null; processing_ms: number | null; attempt_count: number;
    updated_at: string; reviewed_at: string | null; processing_started_at: string | null; ocr_lease_until: string | null; conflicts: unknown[]; error_message: string | null; document: CommodityDocument | CommodityDocument[] | null;
  }>).map(withFiledKind);
  type CommodityDocument = { title: string; original_filename: string | null; archived_at: string | null; status: string; current_version: number; versions: Array<{ id: string; is_current: boolean; version_number: number }>; links: Array<{ entity_type: string; entity_id: string; removed_at: string | null }> };
  const completeComparison = !itemsError && !error && !transportsError && transportCount === vehicles.length && !historyError && historyCount === (quantityHistory ?? []).length && itemCount === quantityItems.length && sourceCount === rows.length;
  const current = (row: typeof rows[number]) => completeComparison && currentCommoditySource(row, one(row.document), shipmentId, vehicles.map(vehicle => vehicle.id));
  const invoiceSources = rows.filter(row => row.source_kind === "invoice" && confirmedCommoditySource(row, current(row)));
  const packingSources = rows.filter(row => row.source_kind === "specification" && confirmedCommoditySource(row, current(row)));
  const matchProducts=(itemRows??[]).flatMap(item=>{const product=one(item.product);return product?.internal_sku ? [{id:item.product_id,sku:product.internal_sku,name:typeof product.name==="string"?product.name:localizedName(product.name),transport:item.shipment_transport_id}]:[];});
  const productsFor=(transport:string|null)=>[...new Map(matchProducts.filter(p=>!transport||p.transport===transport).map(p=>[p.id,p])).values()];
  const matchFor=(row:typeof rows[number])=>{
    const match=matches.find(m=>m.extraction_id===row.id);
    const invoice=rows.find(r=>r.id===match?.invoice_extraction_id), packing=rows.find(r=>r.id===match?.packing_extraction_id);
    return current(row)&&invoice&&packing&&current(invoice)&&current(packing)?mappedEvidence(match,[row,invoice,packing],productsFor(row.shipment_transport_id)):null;
  };
  const quantity = (value: unknown) => value === null || value === undefined || value === "" || !Number.isFinite(Number(value)) ? null : Number(value);
  const shipmentCommodities = (transportId: string | null) => comparisonItems(quantityItems, transportId, vehicles.map(vehicle => vehicle.id)).map(item => ({
    sku: item.product?.internal_sku ?? null, unit: item.uom, hsCode: item.product?.hs_code ?? null,
    ordered: quantity(item.ordered_quantity), confirmed: quantity(item.confirmed_quantity), shipped: quantity(item.shipped_quantity),
  }));
  const ocr = describeOcrConfig(loadOcrConfig());
  const reader = loadDocumentReaderConfig().enabled;
  const currentRows = rows.filter(current);
  const locked = Boolean(shipmentContext?.is_locked) || ["closed", "cancelled"].includes(String(shipmentContext?.status ?? ""));
  const readAgain = (documentId: string, label: string) => permissions["source_documents.extract"] && <form action={retryShipmentSourceOcrAction}>
    <input type="hidden" name="shipment_id" value={shipmentId}/><input type="hidden" name="document_id" value={documentId}/>
    <PendingSubmitButton className="ghost compact" pendingText="Читаем… подождите">{label}</PendingSubmitButton></form>;
  // One document: its values with «Всё верно» first, then what only some documents have (lines, customs, quantities).
  type Parts = Record<"stale" | "vehicle" | "processing" | "retry" | "conflictNote" | "customs" | "matching" | "customsForms" | "refreshLines" | "quantities" | "lines", ReactNode> & { hasLines: boolean };
  const openedDocument = (row: typeof rows[number], parts: Parts) => {
    const sourceCurrent = current(row), confirmed = row.status === "confirmed";
    const values = confirmed ? row.confirmed_data : row.extracted_data;
    const fields = reviewDefinitions(row).map(({ key, label, type }) => {
      const value = values?.[key], confidence = confirmed ? undefined : row.field_evidence?.[key]?.confidence;
      return { key, label, type, value: value === null || value === undefined ? "" : String(value), unsure: confidence !== undefined && confidence < LOW_CONFIDENCE };
    });
    const customs = Boolean(row.extracted_data?.customs_record);
    const reviewable = Boolean(permissions["source_documents.review"]) && ["extracted", "needs_review", "confirmed"].includes(row.status);
    const vehicle = row.shipment_transport_id ? vehicleById.get(row.shipment_transport_id) : undefined;
    const vehicleUnknown = vehicles.length > 1 && !vehicle;
    const vehicleNeeded = vehicleUnknown && !confirmed && VEHICLE_SCOPED_FIELDS.some(field => ![undefined, null, ""].includes(row.extracted_data?.[field] as string));
    return <div id={`source-result-${row.id}`}>
      {!sourceCurrent && <><p className="login-error">Файл заменён или прочитан не полностью. Прочитайте документ ещё раз, тогда его можно будет подтвердить.</p>{readAgain(row.document_id, "Прочитать документ")}</>}
      {parts.processing}
      {row.error_message && !confirmed && <p className="login-error">{row.error_message}</p>}
      {row.status === "failed" && parts.retry}
      {parts.conflictNote}
      {sourceCurrent && fields.length > 0 && !["failed", "pending"].includes(row.status) && <form action={confirmShipmentSourceAction} className="review-form">
        <input type="hidden" name="shipment_id" value={shipmentId}/><input type="hidden" name="extraction_id" value={row.id}/>
        <input type="hidden" name="next" value={only?.next ?? ""}/>{only?.autofilled && <input type="hidden" name="clear_autofill" value="1"/>}
        <ReviewFields key={`${row.id}|${row.updated_at}`} fields={fields} editable={reviewable}/>
        {reviewable && <div className="review-submit">
          {permissions["shipments.update"] && !locked && <label className="check-label"><input type="checkbox" name="apply_to_shipment" defaultChecked={Boolean(only?.clean) && !confirmed && !customs && !vehicleUnknown && !row.conflicts?.length}/> Записать эти данные в карточку поставки</label>}
          <PendingSubmitButton className={confirmed ? "ghost compact" : "primary"} pendingText="Сохраняем…">{confirmed ? "Сохранить исправления" : "Всё верно"}</PendingSubmitButton>
        </div>}
      </form>}
      {vehicles.length > 0 && row.status !== "superseded" && <details className="docs-collapse" open={vehicleNeeded}><summary>{vehicle ? `Машина ${describeTransport(vehicle)}` : vehicleNeeded ? "Укажите машину этого документа" : "Относится ко всей поставке"}</summary>{parts.vehicle}</details>}
      {customs && <>{parts.customs}{parts.matching}{parts.customsForms}</>}
      {(parts.hasLines || parts.quantities) && <details className="docs-collapse"><summary>Строки товара и количества</summary>{parts.lines}{parts.refreshLines}{parts.quantities}</details>}
      {row.status !== "failed" && parts.retry && <details className="docs-collapse"><summary>Прочитать заново</summary>{parts.retry}</details>}
    </div>;
  };
  const resultBody = (row: typeof rows[number]) => {
    const conflicts=Array.isArray(row.conflicts)?row.conflicts.length:0;const definitions=reviewDefinitions(row);const sourceCurrent=current(row);const quantityDocument=row.status==="confirmed"&&QUANTITY_SOURCE_KINDS.has(row.source_kind);
    const stale = !sourceCurrent&&<p className="login-error">Актуальность или полнота источника не подтверждена. Обновите страницу и повторите распознавание; подтверждение и запись количеств отключены.</p>;
    const vehicle = vehicles.length>0&&row.status!=="superseded"&&<div className="source-vehicle-binding">
        {!only&&<span>Относится к: <strong>{row.shipment_transport_id&&vehicleById.get(row.shipment_transport_id)?`автомобилю ${describeTransport(vehicleById.get(row.shipment_transport_id)!)}`:"ко всей поставке"}</strong></span>}
        <SourceTransportContext short={Boolean(only)} shipmentId={shipmentId} extractionId={row.id}
          shipmentLabel={`${({ import: "Импорт", export: "Экспорт", domestic_transfer: "Перемещение" } as Record<string,string>)[shipmentContext?.type ?? ""] ?? "Операция"} · ${shipmentContext?.shipment_number ?? "текущая поставка"}`}
          transportId={row.shipment_transport_id} vehicles={vehicles.map(v=>({id:v.id,label:`Автомобиль ${describeTransport(v)}`}))}
          editable={sourceCurrent&&Boolean(permissions["source_documents.extract"])&&!["confirmed","pending","superseded"].includes(row.status)}
          history={contextError||contextCount!==(contextHistory?.length??0)?[]:(contextHistory??[]).filter(h=>h.extraction_id===row.id)}
          historyUnavailable={!!contextError||contextCount!==(contextHistory?.length??0)} action={assignSourceTransportAction}/>
        {vehicles.length>1&&!row.shipment_transport_id&&row.status!=="confirmed"&&VEHICLE_SCOPED_FIELDS.some(field=>row.extracted_data?.[field]!==undefined&&row.extracted_data?.[field]!==null&&row.extracted_data?.[field]!=="")&&<small className="login-error">В поставке несколько автомобилей: выберите, к какому относится документ, иначе данные водителя и машины не будут записаны.</small>}
      </div>;
    const processing = row.status==="pending"&&<ProcessingStatus serverNow={serverNow} receipts={[{id:row.id,kind:"ocr",state:"running",stage:"recognizing",started_at:row.processing_started_at??row.updated_at,updated_at:row.updated_at,lease_until:row.ocr_lease_until??row.updated_at,finished_at:null,error_code:null}]}/>;
    const ocrNote = row.extraction_method==="ocr"&&["extracted","needs_review"].includes(row.status)&&<div className="setup-notice">Текст получен распознаванием изображения и может содержать ошибки. Сверьте каждое значение с оригиналом: в поставку попадает только то, что вы подтвердите.</div>;
    const retry = row.extraction_method==="ocr"&&permissions["source_documents.extract"]&&(row.status==="failed"||(["extracted","needs_review","confirmed"].includes(row.status)&&permissions["source_documents.review"]))&&<form action={retryShipmentSourceOcrAction} className="source-review-actions"><input type="hidden" name="shipment_id" value={shipmentId}/><input type="hidden" name="document_id" value={row.document_id}/><PendingSubmitButton className="ghost compact" pendingText="Распознаём… подождите">{row.status==="failed"?`Повторить распознавание${row.attempt_count>0?` (попыток: ${row.attempt_count})`:""}`:row.status==="confirmed"?"Отменить подтверждение и распознать заново":"Сбросить результат и распознать заново"}</PendingSubmitButton></form>;
    const conflictNote = conflicts>0&&row.status!=="confirmed"&&<div className="login-error source-conflicts"><strong>Есть расхождения с другими документами.</strong> Выберите верные значения на странице <Link href={`/shipments/${shipmentId}/reconcile`}>«Сверка поставки»</Link> — там видны все документы сразу.</div>;
    const invoiceLines = Array.isArray(row.extracted_data?.invoice_items)&&row.extracted_data.invoice_items.length>0&&<div className="table-wrap"><table className="data-table"><caption>Строки инвойса: подтверждаются вместе с документом и сверяются с позициями поставки</caption><thead><tr><th>№</th><th>Наименование</th><th>ТН ВЭД</th><th>Кол-во</th><th>Цена</th><th>Сумма</th></tr></thead><tbody>{(row.extracted_data.invoice_items as Array<{line_number:number;product_name:string;hs_code:string;uom:string;quantity:number;unit_price:number;line_total:number}>).map(line=><tr key={line.line_number}><td>{line.line_number}</td><td>{line.product_name}</td><td>{line.hs_code}</td><td>{line.quantity} {line.uom}</td><td>{line.unit_price}</td><td>{line.line_total}</td></tr>)}</tbody></table></div>;
    const supplier = <SupplierEvidence invoice={row.extracted_data?.commodity_invoice} packing={row.extracted_data?.packing_evidence} lots={row.extracted_data?.supplier_lots} current={sourceCurrent}/>;
    const receivingLines = sourceCurrent&&<ReceivingLotsTable value={row.extracted_data?.receiving_lots}/>;
    const customs = Boolean(row.extracted_data?.customs_record)&&<><p className="form-help">Область сверки: {row.shipment_transport_id ? (vehicleById.has(row.shipment_transport_id) ? `автомобиль ${describeTransport(vehicleById.get(row.shipment_transport_id)!)}` : "недоступный автомобиль") : "вся поставка"}. Позиции других автомобилей не добавляются к данным выбранной машины.</p><CustomsEvidence value={row.extracted_data.customs_record} invoices={comparisonSources(invoiceSources, row.shipment_transport_id).map(source => source.extracted_data?.commodity_invoice).filter(isCommodityInvoice)} packing={comparisonSources(packingSources, row.shipment_transport_id).map(source => source.extracted_data?.packing_evidence).filter(isPackingEvidence)} readiness={readiness} shipment={shipmentCommodities(row.shipment_transport_id)} current={current(row)} reviewed={row.status==="confirmed"&&Boolean(row.reviewed_at)&&(!row.confirmed_data.customs_mapping_id||row.confirmed_data.customs_mapping_id===matchFor(row)?.match.id)} mapped={matchFor(row)}/></>;
    const matching = sourceCurrent&&permissions["products.view"]&&<>
        {!matchesComplete&&<p className="login-error">Не удалось загрузить полную историю сопоставлений. Новое сопоставление временно недоступно.</p>}
        {matchesComplete&&<CustomsMatchForm shipmentId={shipmentId} declaration={row} invoices={invoiceSources.filter(s=>s.shipment_transport_id===row.shipment_transport_id).map(s=>({...s,title:one(s.document)?.title??"Инвойс"}))} packing={packingSources.filter(s=>s.shipment_transport_id===row.shipment_transport_id).map(s=>({...s,title:one(s.document)?.title??"Упаковочный лист"}))} products={productsFor(row.shipment_transport_id)} history={matches.filter(m=>m.extraction_id===row.id)} editable={Boolean(permissions["source_documents.review"])}/>}
        {row.confirmed_data.customs_mapping_id&&!matchFor(row)&&<p className="login-error">Прежнее подтверждение сохранено в истории. Сопоставление устарело или недоступно: нужна новая сверка.</p>}
      </>;
    const customsForms = sourceCurrent&&permissions["source_documents.review"]&&Boolean(row.extracted_data?.customs_record)&&row.extracted_data.customs_record!==null&&typeof row.extracted_data.customs_record==="object"&&"kind" in row.extracted_data.customs_record&&["declaration","value_declaration","transit"].includes(String(row.extracted_data.customs_record.kind))&&<>
        <Link className="ghost button-link compact" href={`/documents/${row.document_id}/download?version=${row.document_version_id}`}>Открыть оригинал таможенного документа</Link>
        <CustomsReviewForm shipmentId={shipmentId} extractionId={row.id} versionId={row.document_version_id} record={row.extracted_data.customs_record} mappingId={matchFor(row)?.match.id} note={row.confirmed_data?.customs_review_note} reviewedAt={row.status==="confirmed"&&(!row.confirmed_data.customs_mapping_id||row.confirmed_data.customs_mapping_id===matchFor(row)?.match.id)?row.reviewed_at:null}/>
        {row.extracted_data.customs_record.kind==="declaration"&&row.extraction_method==="text_layer"&&permissions["source_documents.extract"]&&<CustomsRevisionForm shipmentId={shipmentId} documentId={row.document_id} extractionId={row.id} versionId={row.document_version_id} updatedAt={row.updated_at}/>}
      </>;
    const refreshLines = sourceCurrent&&row.source_kind==="invoice"&&row.extraction_method==="text_layer"&&row.status==="confirmed"&&permissions["source_documents.extract"]&&permissions["source_documents.review"]&&<form action={retryShipmentSourceOcrAction} className="source-review-actions"><input type="hidden" name="shipment_id" value={shipmentId}/><input type="hidden" name="document_id" value={row.document_id}/><PendingSubmitButton className="ghost compact" pendingText="Обновляем строки…">Обновить строки инвойса, сохранив подтверждения</PendingSubmitButton></form>;
    const commodityNote = isCommodityInvoice(row.extracted_data?.commodity_invoice)&&<p>Для сверки с декларацией прочитано строк инвойса: {row.extracted_data.commodity_invoice.items.length}. {row.extracted_data.commodity_invoice.warnings.join(" ")} Эти строки не записываются автоматически в количества поставки. {row.status==="confirmed"&&"Ручные подтверждения реквизитов сохранены; товарные строки являются отдельным результатом чтения."}</p>;
    const form = sourceCurrent&&definitions.length>0&&!["failed","pending"].includes(row.status)&&<form action={confirmShipmentSourceAction} className="source-review-form"><input type="hidden" name="shipment_id" value={shipmentId}/><input type="hidden" name="extraction_id" value={row.id}/><div className="source-field-grid">{definitions.map(field=>{const key=field.key;const current=row.status==="confirmed"?row.confirmed_data?.[key]:row.extracted_data?.[key];const confidence=row.status==="confirmed"?undefined:row.field_evidence?.[key]?.confidence;return <label key={key} className={confidence!==undefined&&confidence<LOW_CONFIDENCE?"low-confidence":undefined}>{field.label}{confidence!==undefined&&<small>{Math.round(confidence*100)}% уверенности{confidence<LOW_CONFIDENCE?" · проверьте по оригиналу":""}</small>}<input name={`field_${key}`} type={field.type} step={field.type==="number"?"0.001":undefined} min={field.type==="number"?"0":undefined} defaultValue={current===null||current===undefined?"":String(current)}/></label>;})}</div>{permissions["source_documents.review"]&&["extracted","needs_review","confirmed"].includes(row.status)&&<div className="source-review-actions">{permissions["shipments.update"]&&<label className="check-label"><input type="checkbox" name="apply_to_shipment"/> Записать применимые данные в поставку и автомобиль</label>}<button className="primary compact" type="submit">{row.status==="confirmed"?"Сохранить исправления":"Подтвердить данные"}</button></div>}</form>;
    const quantities = quantityDocument&&<DocumentQuantitiesForm shipmentId={shipmentId} extractionId={row.id} sourceKind={row.source_kind} transportId={row.shipment_transport_id} items={quantityItems} lines={Array.isArray(row.extracted_data?.invoice_items)?row.extracted_data.invoice_items as DocumentLine[]:[]} history={(quantityHistory??[]) as QuantityHistoryRow[]} canApply={canApplyQuantities&&sourceCurrent}/>;
    if (only) return openedDocument(row, { stale, vehicle, processing, retry, conflictNote, customs, matching, customsForms, refreshLines, quantities,
      lines: <>{invoiceLines}{supplier}{receivingLines}{commodityNote}</>, hasLines: Boolean(invoiceLines) || hasReviewTables(row.extracted_data) });
    return (
      <div id={`source-result-${row.id}`} tabIndex={-1}>
      {stale}{vehicle}{processing}{ocrNote}{retry}{conflictNote}{invoiceLines}{supplier}{receivingLines}{customs}{matching}{customsForms}{refreshLines}{commodityNote}{form}{quantities}
      </div>
    );
  };
  if (only) {
    const own = rows.filter(row => row.document_id === only.documentId);
    const row = own.find(current) ?? own[0];
    return <div id="source-documents" className="source-opened">
      {error && <p className="login-error" role="alert">Не удалось загрузить прочитанные данные. Обновите страницу.</p>}
      {!error && !completeComparison && <p className="login-error">Не удалось получить все документы или позиции поставки. Подтвердить данные пока нельзя, обновите страницу.</p>}
      {row ? resultBody(row) : !error && <><p className="form-help">Nexus ещё не читал этот документ.</p>{readAgain(only.documentId, "Прочитать документ")}</>}
    </div>;
  }
  return <section className="panel admin-section" id="source-documents">
    <div className="panel-heading"><div><p className="eyebrow">Исходные документы</p><h2>{workspace ? "Распознать загруженные файлы" : "Загрузить и распознать документы"}</h2></div><div className="topbar-actions">
      {permissions["documents.create"]&&<Link className="ghost button-link compact" href={`/documents?object=shipment:${shipmentId}`}>Открыть журнал</Link>}
      {rows.length>0&&<Link className="ghost button-link compact" href={`/shipments/${shipmentId}/reconcile`}>Сверка поставки</Link>}
      {permissions["source_documents.extract"]&&<form action={extractShipmentSourcesAction}><input type="hidden" name="shipment_id" value={shipmentId}/><PendingSubmitButton className="primary compact" pendingText="Распознаём…">Распознать и сверить</PendingSubmitButton></form>}
    </div></div>
    {notice?.kind==="error"&&<div className="login-error admin-message" role="status">{notice.message}</div>}
    {notice?.kind==="success"&&<div className="login-success admin-message" role="status">{notice.message}</div>}
    <p className="form-help">{workspace ? "Файлы из папки загружаются на первом шаге. Нажмите «Распознать и сверить», затем проверьте тип, автомобиль и каждое найденное значение." : "Выберите сразу инвойс, договор-заявку, документы автомобиля, прицепа и водителя. После загрузки система автоматически определит типы, прочитает комплект и сопоставит найденные реквизиты."} {reader?"Сканы, фотографии и PDF, где реквизиты не нашлись по тексту, читает ИИ (Claude); результат всегда проверяет сотрудник.":ocr.enabled?"Сканы и фотографии читаются распознаванием текста (OCR); результат всегда проверяет сотрудник.":"Сканы и фотографии пока не читаются: OCR не настроен администратором."}</p>
    {!workspace&&permissions["documents.create"]&&<BulkDocumentUpload types={(types??[]).map(type=>({id:type.id,code:type.code,name:type.name_ru,category:type.category}))} primaryLink={`shipment:${shipmentId}`} autoExtractShipmentId={shipmentId} transports={vehicles.map(vehicle=>({id:vehicle.id,label:describeTransport(vehicle)}))}/>}
    <div className="panel-heading source-results-heading"><div><p className="eyebrow">Проверка по оригиналам</p><h3>Результаты распознавания</h3></div></div>
    {error&&<div className="setup-notice" role="alert">Не удалось загрузить результаты чтения. Обновите страницу. Если ошибка повторится, сообщите администратору номер поставки.</div>}
    {completeComparison && currentRows.length > 0 && <>
      <dl className="source-reading-summary" aria-label="Состояние сохранённых результатов чтения">
        <div><dt>Чтение подтверждено</dt><dd>{currentRows.filter(row => row.status === "confirmed" && row.reviewed_at).length}</dd></div>
        <div><dt>Проверить поля</dt><dd>{currentRows.filter(row => ["extracted", "needs_review"].includes(row.status) || row.status === "confirmed" && !row.reviewed_at).length}</dd></div>
        <div><dt>Другие результаты и история</dt><dd>{rows.length - currentRows.length}</dd></div>
      </dl>
      <p className="source-reading-next">Откройте строки ниже и сверьте поля с оригиналами. Там же показаны прежние версии и ошибки чтения. Комплект документов и расхождения проверяйте в блоке «Сверка».</p>
    </>}
    {notice?.kind === "error" && <p className="source-reading-next">Проверьте сохранённые результаты по каждому файлу ниже. Для непрочитанного документа откройте строку с причиной и повторите чтение кнопкой внутри неё. Если результаты не загрузились, сначала обновите страницу.</p>}
    {!error&&!completeComparison&&<p className="login-error">Не удалось получить полный список источников или позиций поставки. Сверка и подтверждение временно недоступны.</p>}
    {!error&&<div className="source-review-list">{rows.map(row=>{const document=one(row.document);const fields=recognizedFieldCount(row.extracted_data??{});const conflicts=Array.isArray(row.conflicts)?row.conflicts.length:0;const quantityDocument=row.status==="confirmed"&&QUANTITY_SOURCE_KINDS.has(row.source_kind);const quantitiesWritten=(quantityHistory??[]).some(entry=>entry.extraction_id===row.id);return <details className="source-review-card" key={row.id} open={["pending","extracted","needs_review"].includes(row.status)||(quantityDocument&&canApplyQuantities&&!quantitiesWritten)}><summary><div><strong>{document?.title??sourceLabel[row.source_kind]??"Исходный документ"}</strong><small>{sourceLabel[row.source_kind]??row.source_kind} · найдено полей: {fields}{conflicts&&row.status!=="confirmed"?` · расхождений: ${conflicts}`:""}{quantityDocument?(quantitiesWritten?" · количества записаны":" · количества не записаны"):""}</small>{row.extraction_method==="ocr"&&<small>{row.ocr_provider==="claude"?`Прочитано ИИ (Claude)${readerModelsLabel(row.extractor_version)?`: ${readerModelsLabel(row.extractor_version)}`:""}`:`Распознано по изображению (OCR) · ${row.ocr_provider} ${row.ocr_provider_version}`}{row.ocr_page_count?` · стр.: ${row.ocr_page_count}`:""}{row.ocr_confidence!==null?` · уверенность ${Math.round(row.ocr_confidence*100)}%`:""}{row.processing_ms!==null?` · ${(row.processing_ms/1000).toLocaleString("ru-RU",{maximumFractionDigits:1})} с`:""}</small>}{row.error_message&&<small>{row.status==="confirmed"?"До ручной проверки OCR сообщал: ":""}{row.error_message}</small>}</div><span className={`doc-badge doc-status-${row.status}`}>{row.status==="pending"?"Состояние обработки — ниже":statusLabel[row.status]??row.status}</span></summary>
      {resultBody(row)}
    </details>;})}{!rows.length&&<div className="empty-state">{workspace ? "Нет результатов чтения. Загрузите выбранные файлы на первом шаге, затем нажмите «Распознать и сверить»." : "Загрузите исходные документы поставки — распознавание начнётся автоматически."}</div>}</div>}
  </section>;
}
