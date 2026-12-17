import { Fragment } from "react";
import { PendingSubmitButton } from "@/components/pending-submit-button";
import { WorkflowHelp } from "@/components/workflow-help";
import { loadDocumentActions } from "@/lib/documents/load-actions";
import { DocumentActions } from "@/components/documents/document-actions";
import Link from "next/link";
import { cargoOperation } from "@/lib/shipments/pallet-weight";
import { QuantityProvenancePanel } from "@/components/shipments/quantity-provenance-panel";
import { buildShipmentDocumentReadiness } from "@/lib/templates/readiness";
import { notFound } from "next/navigation";
import { AppSidebar } from "@/components/app-sidebar";
import { ShipmentTransportsPanel } from "@/components/shipments/shipment-transports-panel";
import { ShipmentActualDatesPanel } from "@/components/shipments/shipment-actual-dates-panel";
import { ShipmentDriveFolderPanel } from "@/components/documents/shipment-drive-folder-panel";
import { DocumentSearchBox } from "@/components/documents/document-search";
import { SHIPMENT_DOCUMENTS_GROUP } from "@/components/documents/tab-fold";
import { extractShipmentSourcesAction } from "@/app/shipments/source-document-actions";
import { AutoExtractAfterImport } from "@/components/documents/auto-extract-after-import";
import { InvoiceGoodsPanel } from "@/components/shipments/invoice-goods-panel";
import { ShipmentSourceDocumentsPanel } from "@/components/documents/shipment-source-documents-panel";
import { ShipmentDocumentReadiness } from "@/components/documents/shipment-document-readiness";
import { ShipmentDocumentCheckPanel } from "@/components/documents/shipment-document-check-panel";
import { ShipmentDocumentsOverview } from "@/components/documents/shipment-documents-overview";
import { LogistShipmentPanel } from "@/components/logist/logist-shipment-panel";
import { OperationTabs } from "@/components/operation-tabs";
import { ShipmentRelatedDocuments } from "@/components/related/shipment-related-documents";
import { Fold, KeyFigures } from "@/components/fold";
import { FoldControls } from "@/components/fold-controls";
import { foldOpen } from "@/lib/ui/folds";
import { foldState } from "@/lib/ui/folds-server";
import { requirePageUser } from "@/lib/auth/access";
import { buildShipmentLoadSummary, sumShipmentLoadLines } from "@/lib/shipments/load-summary";
import { loadGenerationPreview } from "@/lib/templates/generation-service";
import { selectAll } from "@/lib/supabase/select-all";
import { linesByTruckAndOrder, shipmentOrderCodes } from "@/lib/shipments/order-codes";
import {
  addShipmentItem,
  allocateShipmentItem,
  changeShipmentOperationalState,
  changeStageStatus,
  deleteShipmentItem,
  reopenShipment,
  setShipmentItemOrder,
  updateShipmentItem,
} from "../actions";

const shipmentStatus:Record<string,string>={planning:"Планирование",in_production:"У производителя",preparing_transport:"Подготовка перевозки",in_transit:"В пути",customs:"Таможня",receiving:"Приёмка",sales:"Реализация",closed:"Закрыта",on_hold:"Приостановлена",cancelled:"Отменена"};
const stageStatus:Record<string,string>={pending:"Ожидает",in_progress:"В работе",blocked:"Заблокирован",completed:"Завершён",skipped:"Пропущен",not_applicable:"Не требуется"};
const expenseType:Record<string,string>={goods_cost:"Стоимость товара",transport:"Перевозка",logistics:"Логистика",broker_fee:"Брокер",customs_duty:"Пошлина",tax:"НДС",stickering:"Стикеровка",marking:"Маркировка",bank_fee:"Банк",promo:"Промо",return:"Возврат",other:"Прочее"};
const UNIT_SHORT:Record<string,string>={piece:"шт",box:"кор",layer:"слой",pallet:"пал",truck:"маш"};
function name(value:unknown){if(!value||typeof value!=="object")return "—";const v=value as Record<string,unknown>;return String(v.ru??v.en??"—");}
function one<T>(value:T|T[]|null|undefined){return Array.isArray(value)?value[0]:value??undefined;}
const SHIPMENT_TABS=["main","items","quantities","load","delivery","documents","expenses","related","stages","history"] as const;
// Permission codes the panels of a tab ask for; the page asks for them together with its own, so the panels find the
// answers ready (src/lib/permissions.ts). Each panel still asks, and checks, for itself.
const PANEL_PERMISSIONS={
  main:["shipments.view","documents.view"],
  documents:["shipments.view","documents.view","documents.drive.view","tasks.create","source_documents.extract","source_documents.review","shipments.update","products.view","documents.update"],
  stages:["shipments.backdate"],
} as const;
const loadNumber=(value:number|null,maximumFractionDigits=3)=>value===null?"—":value.toLocaleString("ru-RU",{maximumFractionDigits});
const uomLabel:Record<string,string>={piece:"шт.",box:"кор.",layer:"слой",pallet:"пал.",truck:"маш."};

export type ShipmentPageProps={params:Promise<{id:string}>;searchParams:Promise<{error?:string;success?:string;source_error?:string;source_success?:string;check_error?:string;check_success?:string;tab?:string;extract?:string}>};

// The shipment card. It is the page /shipments/[id] (./page.tsx) and, opened from the list of shipments, the panel on the
// right over the list (../@panel/(.)[id]/page.tsx, owner decision of 05.12.2026): `embedded` leaves out the menu, and
// links to this same card are not prefetched there (docs/side-panel.md).
export async function ShipmentView({params,searchParams,embedded=false}:ShipmentPageProps&{embedded?:boolean}){
  const {id}=await params; const notices=await searchParams; const tab=SHIPMENT_TABS.includes(notices.tab as typeof SHIPMENT_TABS[number])?notices.tab:"main";
  const {profile,roles,supabase,permissions:permissions}=await requirePageUser(["inventory.receive","templates.generate","documents.create","finance.view","prices.purchase.view","shipments.reopen",...PANEL_PERMISSIONS[tab as keyof typeof PANEL_PERMISSIONS]??[]] as const);
  // Only the open tab is rendered (OperationTabs): what a single tab needs is read only for it, and everything that does
  // not depend on another answer is read in one round trip (performance measurement 25.11.2026).
  const none=Promise.resolve({data:[] as never[],error:null});
  const [{data:shipment,error},{data:runs},{data:products},{data:items},{data:transports},{data:receipts},{data:expenses},{data:stageHistory},{data:itemPrices},{data:templates}]=await Promise.all([
    supabase.from("shipments").select("id,shipment_number,project_code,type,status,hold_reason,cancel_reason,is_locked,closed_at,closer:profiles!shipments_closed_by_fkey(full_name),planned_ready_date,planned_arrival_date,created_at,supplier_id,customer_id,supplier:counterparties!shipments_supplier_id_fkey(legal_name,short_name),customer:counterparties!shipments_customer_id_fkey(legal_name,short_name),route:routes(name),warehouse:warehouses(name),currency:currencies(id,code),responsible:profiles!shipments_responsible_user_id_fkey(full_name)").eq("id",id).maybeSingle(),
    supabase.from("shipment_stage_runs").select("id,status,is_required,status_reason,started_at,completed_at,performed_by_name,shipment_transport_id,stage:shipment_stages(code,name,sequence_order,requirement,status_category,scope),transport:shipment_transports(sequence_no)").eq("shipment_id",id).order("created_at"),
    tab==="items"?selectAll((from,to)=>supabase.from("products").select("id,internal_sku,name,brand,product_suppliers(supplier_id,status)").eq("status","active").order("internal_sku").order("id").range(from,to)):none,
    supabase.from("shipment_items").select("id,product_id,shipment_transport_id,order_code,uom,ordered_quantity,confirmed_quantity,shipped_quantity,received_quantity,item_currency:currencies(code),product:products(id,internal_sku,name,brand,packaging:product_packaging(uom,units_per_parent,gross_weight_kg,net_weight_kg)),transport:shipment_transports(sequence_no)").eq("shipment_id",id).order("created_at"),
    supabase.from("shipment_transports").select("id,sequence_no,status,planned_loading_date,planned_arrival_date,temperature_setpoint,notes,driver_name,driver_phone,driver_document,vehicle_plate,vehicle_make,trailer_plate,trailer_make,carrier_name,purchase_pallet_tare_kg,sale_pallet_tare_kg").eq("shipment_id",id).order("sequence_no"),
    supabase.from("shipment_transport_receipts").select("shipment_transport_id").eq("shipment_id",id),
    supabase.from("expenses").select("id,document_id,expense_type,amount,incurred_at,is_planned,status,currency:currencies(code),payee:counterparties!expenses_payee_counterparty_id_fkey(short_name,legal_name)").eq("shipment_id",id).order("incurred_at",{ascending:false}),
    supabase.from("shipment_stage_history").select("id,from_status,to_status,performed_by_name,reason,created_at,run:shipment_stage_runs(stage:shipment_stages(name),transport:shipment_transports(sequence_no)),user:profiles!shipment_stage_history_changed_by_fkey(full_name)").eq("shipment_id",id).order("created_at",{ascending:false}),
    permissions["prices.purchase.view"]?supabase.rpc("my_shipment_item_purchase_prices",{p_shipment_id:id}):none,
    tab==="documents"&&permissions["templates.generate"]&&permissions["documents.create"]?supabase.from("document_templates").select("id,name,flow_direction,counterparty_id,type:document_types(name_ru),current:document_template_versions(mime_type,is_current)").eq("status","approved").eq("is_active",true).eq("current.is_current",true).order("name"):none,
  ]);
  if(error||!shipment)notFound();
  const priceByItem=new Map<string,number|string|null>((itemPrices??[]).map((row:{item_id:string;unit_price:number|string|null})=>[row.item_id,row.unit_price]));
  const visibleItems=(items??[]).map(item=>({...item,unit_price:priceByItem.get(item.id)??null}));
  // Packaging comes with the items (one row per product, as the former separate read by product ids returned it).
  const loadPackaging=[...new Map(visibleItems.flatMap(item=>{const product=one(item.product);return product?[[product.id,(product.packaging??[]).map(row=>({product_id:product.id,...row}))] as const]:[];})).values()].flat();
  const loadSummary=buildShipmentLoadSummary(visibleItems as Array<Record<string,unknown>>,(loadPackaging??[]) as Array<Record<string,unknown>>, {operation:cargoOperation(shipment.type),transports:transports??[]});
  const itemById=new Map(visibleItems.map(item=>[item.id,item]));
  const unallocatedLoadLines=loadSummary.lines.filter(line=>!line.transportId);
  const loadGroups=[...(transports??[]).map(transport=>({id:transport.id,label:`Автомобиль №${transport.sequence_no}`,lines:loadSummary.lines.filter(line=>line.transportId===transport.id)})),...(unallocatedLoadLines.length?[{id:"unallocated",label:"Не распределено",lines:unallocatedLoadLines}]:[])].filter(group=>group.lines.length>0);
  const availableProducts=(products??[]).filter((product)=>shipment.type!=="import"||product.product_suppliers?.some((link)=>link.supplier_id===shipment.supplier_id&&link.status==="active"));
  const supplier=one(shipment.supplier); const customer=one(shipment.customer); const route=one(shipment.route);
  const warehouse=one(shipment.warehouse); const currency=one(shipment.currency); const responsible=one(shipment.responsible);
  const canEdit=!shipment.is_locked&&!['on_hold','cancelled','closed'].includes(shipment.status);
  // Several orders in one shipment (variant 1А): lines by truck and order; the order is chosen among the project codes.
  const orderCodes=shipmentOrderCodes(shipment.project_code); const multiOrder=orderCodes.length>1;
  const itemGroups=linesByTruckAndOrder(visibleItems,transports??[],orderCodes);
  const canPrice=Boolean(permissions["prices.purchase.view"]); let lineNumber=0;
  const money=(value:number)=>value.toLocaleString("ru-RU",{minimumFractionDigits:2,maximumFractionDigits:2});
  // Sums by currency: an item priced in another currency than the shipment's is not added to it.
  const moneyTotal=(lines:typeof visibleItems)=>{const totals=new Map<string,number>();for(const line of lines){if(line.unit_price===null)continue;const code=one(line.item_currency)?.code??currency?.code??"";totals.set(code,(totals.get(code)??0)+Number(line.unit_price)*Number(line.ordered_quantity));}
    return [...totals].map(([code,value])=>`${money(value)}${code?` ${code}`:""}`).join(" + ");};
  const receivedTransports=new Set((receipts??[]).map((receipt)=>receipt.shipment_transport_id));
  const generationTemplates=(templates??[]).filter(template=>{const current=one(template.current)?.mime_type;const partyMatches=!template.counterparty_id||(template.flow_direction==="input"?template.counterparty_id===shipment.supplier_id:template.counterparty_id===shipment.customer_id);return partyMatches&&["application/vnd.openxmlformats-officedocument.wordprocessingml.document","application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"].includes(String(current));});
  let generationPreview:Awaited<ReturnType<typeof loadGenerationPreview>>|null=null;
  if(generationTemplates.length){try{generationPreview=await loadGenerationPreview(supabase,generationTemplates[0].id,id,false);}catch{generationPreview=null;}}
  const documentReadiness=generationPreview?buildShipmentDocumentReadiness(generationPreview.data,generationPreview.confirmedSourceFields):null;
  // Design step 2: the key figures stay at the top on every tab; secondary blocks fold with a summary; the notices of a
  // held, closed or cancelled shipment are above the tabs and never fold. Open blocks: the choice of this device.
  const folds=await foldState();
  const dayText=(value:string|null|undefined)=>value?new Intl.DateTimeFormat("ru-RU").format(new Date(value)):"—";
  const completedStages=runs?.filter(run=>run.status==="completed").length??0;const blockedStages=runs?.filter(run=>run.status==="blocked").length??0;
  const receivedItems=visibleItems.filter(item=>item.received_quantity!=null).length;
  const onRoad=(transports??[]).filter(transport=>["in_transit","at_customs"].includes(transport.status)).length;
  const held=shipment.status==="on_hold";const manageId=held?"shipment.manage.hold":"shipment.manage";
  const loadLinesId=loadSummary.warnings.length?"shipment.load-lines.warn":"shipment.load-lines";
  const canGenerate=!!(permissions["templates.generate"]&&permissions["documents.create"]);
  const foldTabs=["main","load","related","documents"];
  // «Документы»: every block is one line and one is open at a time (owner request 16.12.2026). Open is the block a
  // notice belongs to, else the one this device kept open, else the documents table (owner 17.12.2026: like 1C).
  const documentBlocks=["shipdocs.check","shipdocs.list","shipdocs.reading","shipment.generate","shipdocs.drive"];
  const openDocumentBlock=notices.check_error||notices.check_success?"shipdocs.check":notices.source_error||notices.source_success||notices.extract==="1"?"shipdocs.reading"
    :documentBlocks.find(block=>foldOpen(folds,block,false))??(foldOpen(folds,"shipdocs.list",true)?"shipdocs.list":null);
  const documentFold=(block:string)=>({open:openDocumentBlock===block,defaultOpen:block==="shipdocs.list"});
  const readinessDone=documentReadiness?documentReadiness.items.filter(item=>item.ready).length:0;
  const expenseDocuments = await loadDocumentActions(supabase, notices.tab === "expenses" && permissions["finance.view"] ? (expenses ?? []).map(row => row.document_id) : []);
  const card=<section className="workspace admin-workspace">
    <header className="topbar"><div><p className="eyebrow">Поставка · {shipment.type}</p><h1>{shipment.shipment_number}</h1></div><div className="topbar-actions"><span className={`status shipment-${shipment.status}`}>{shipmentStatus[shipment.status]??shipment.status}</span><Link className="ghost button-link" href={`/shipments/${shipment.id}/batches`}>Партии и наклейки</Link><Link className="ghost button-link" href={`/shipments/${shipment.id}/report`}>Отчёт</Link><Link className="ghost button-link" href={`/tasks?view=all&shipment=${shipment.id}`}>Задачи поставки</Link><Link className="ghost button-link" href="/shipments">К реестру</Link></div></header>
    <WorkflowHelp section="shipments"/>
    {notices.error&&<div className="login-error admin-message">{notices.error}</div>}{notices.success&&<div className="login-success admin-message">{notices.success}</div>}
    {shipment.status==="on_hold"&&shipment.hold_reason&&<div className="setup-notice"><strong>Поставка приостановлена:</strong> {shipment.hold_reason}</div>}
    {shipment.status==="closed"&&<section className="setup-notice shipment-closed-notice"><div><strong>Поставка закрыта</strong>{shipment.closed_at?` ${new Intl.DateTimeFormat("ru-RU",{dateStyle:"medium",timeStyle:"short",timeZone:"Asia/Qyzylorda"}).format(new Date(shipment.closed_at))}`:""}{one(shipment.closer)?.full_name?` · ${one(shipment.closer)?.full_name}`:""}. Изменения позиций, автомобилей и этапов недоступны.</div>{permissions["shipments.reopen"]&&<form action={reopenShipment} className="inline-item-form"><input type="hidden" name="shipment_id" value={shipment.id}/><input name="reason" required maxLength={500} placeholder="Причина повторного открытия" aria-label="Причина повторного открытия"/><PendingSubmitButton pendingText="Выполняем…" className="ghost compact" type="submit">Открыть повторно</PendingSubmitButton></form>}</section>}
    {shipment.status==="cancelled"&&shipment.cancel_reason&&<div className="login-error admin-message"><strong>Поставка отменена:</strong> {shipment.cancel_reason}</div>}
    <KeyFigures label="Ключевые цифры поставки" items={[
      {label:"Плановое прибытие",value:dayText(shipment.planned_arrival_date),note:`готовность ${dayText(shipment.planned_ready_date)}`},
      {label:"Позиций",value:String(visibleItems.length),note:`принято ${receivedItems}`},
      {label:"Автомобилей",value:String(transports?.length??0),note:`в пути ${onRoad} · принято ${receivedTransports.size}`},
      {label:"Этапы",value:`${completedStages} из ${runs?.length??0}`,note:blockedStages?`заблокировано ${blockedStages}`:"завершено",tone:blockedStages?"warning":undefined},
      {label:"Ответственный",value:responsible?.full_name||"—",note:`валюта ${currency?.code||"—"}`},
    ]}/>
    <OperationTabs activeTab={notices.tab} defaultTab="main" prefetch={embedded?false:undefined} tools={foldTabs.includes(tab??"main")?<FoldControls openLabel={tab==="documents"?null:undefined}/>:undefined} tabs={[
      {id:"main",label:"Основное"},
      {id:"items",label:"Товары",badge:visibleItems.length},
      {id:"quantities",label:"Откуда количество"},
      {id:"load",label:"Загрузка",badge:loadSummary.warnings.length||undefined},
      {id:"delivery",label:"Доставка",badge:transports?.length??0},
      {id:"documents",label:"Документы"},
      {id:"expenses",label:"Расходы",badge:expenses?.length??0},
      {id:"related",label:"Связанные документы"},
      {id:"stages",label:"Этапы",badge:`${runs?.filter(run=>run.status==="completed").length??0}/${runs?.length??0}`},
      {id:"history",label:"История",badge:stageHistory?.length??0},
    ]}>
    <>
    {!shipment.is_locked&&shipment.status!=="closed"&&shipment.status!=="cancelled"&&<Fold id={manageId} defaultOpen={held} open={foldOpen(folds,manageId,held)} eyebrow="Управление" title={held?"Возобновить или отменить":"Приостановить или отменить"}
      summary={held?"поставка приостановлена — возобновите её, когда причина устранена":"поставка в работе · приостановка и отмена — с причиной"}>
      <section className="shipment-state-bar">
      {shipment.status==="on_hold"?<form action={changeShipmentOperationalState}><input type="hidden" name="shipment_id" value={shipment.id}/><input type="hidden" name="operation" value="resume"/><PendingSubmitButton pendingText="Выполняем…" className="primary compact" type="submit">Возобновить поставку</PendingSubmitButton></form>:<form action={changeShipmentOperationalState}><input type="hidden" name="shipment_id" value={shipment.id}/><input type="hidden" name="operation" value="hold"/><input name="reason" required placeholder="Причина приостановки"/><PendingSubmitButton pendingText="Выполняем…" className="ghost compact" type="submit">Приостановить</PendingSubmitButton></form>}
      <form action={changeShipmentOperationalState}><input type="hidden" name="shipment_id" value={shipment.id}/><input type="hidden" name="operation" value="cancel"/><input name="reason" required placeholder="Причина отмены"/><PendingSubmitButton pendingText="Выполняем…" className="danger-button compact" type="submit">Отменить поставку</PendingSubmitButton></form>
    </section></Fold>}
    <Fold id="shipment.main" defaultOpen open={foldOpen(folds,"shipment.main",true)} eyebrow="Поставка" title="Основные данные"
      summary={[shipment.project_code,supplier?.short_name||supplier?.legal_name||customer?.short_name||customer?.legal_name,name(route?.name)].filter(item=>item&&item!=="—").join(" · ")}>
      <div className="operation-facts">
        <div><small>Проект</small><strong>{shipment.project_code||"—"}</strong></div>
        <div><small>Контрагент</small><strong>{supplier?.short_name||supplier?.legal_name||customer?.short_name||customer?.legal_name||"Контрагент не указан"}</strong></div>
        <div><small>Маршрут</small><strong>{name(route?.name)}</strong></div>
        <div><small>Склад</small><strong>{name(warehouse?.name)}</strong></div>
        <div><small>Ответственный</small><strong>{responsible?.full_name||"—"}</strong></div>
        <div><small>Валюта</small><strong>{currency?.code||"—"}</strong></div>
        <div><small>Плановое прибытие</small><strong>{dayText(shipment.planned_arrival_date)}</strong></div>
        <div><small>Готовность</small><strong>{dayText(shipment.planned_ready_date)}</strong></div>
      </div>
    </Fold>
    <LogistShipmentPanel shipmentId={shipment.id}/>
    </>
      <>{tab==="items"&&<InvoiceGoodsPanel supabase={supabase} orderCodes={orderCodes} shipmentId={shipment.id} supplierId={shipment.supplier_id??null} shipmentCurrencyId={currency?.id??null} editable={canEdit}
        products={availableProducts.map(product=>({id:product.id,sku:product.internal_sku,name:name(product.name)}))} transports={(transports??[]).map(truck=>({id:truck.id,sequence_no:truck.sequence_no}))}
        items={visibleItems.map(item=>{const product=one(item.product);return {id:item.id,productId:item.product_id,transportId:item.shipment_transport_id,quantity:Number(item.ordered_quantity),uom:item.uom,
          price:item.unit_price===null?null:Number(item.unit_price),received:item.received_quantity!=null,orderCode:item.order_code??null,label:`${product?.internal_sku??""} · ${name(product?.name)}`};})}/>}
      <section className="panel admin-section"><div className="panel-heading"><div><p className="eyebrow">Заказ поставщику</p><h2>Позиции</h2></div><span className="page-count">{visibleItems.length}</span></div>
        {canEdit&&<details className="shipment-add-item"><summary>+ Добавить вручную</summary>
          <form action={addShipmentItem} className="shipment-subform"><input type="hidden" name="shipment_id" value={shipment.id}/><input type="hidden" name="currency_id" value={currency?.id??""}/>
          <label>Товар<select name="product_id" required defaultValue=""><option value="" disabled>Выберите товар поставщика</option>{availableProducts.map((product)=><option value={product.id} key={product.id}>{product.internal_sku} · {name(product.name)}</option>)}</select></label>
          {multiOrder&&<label>Заказ<select name="order_code" required defaultValue=""><option value="" disabled>Выберите заказ</option>{orderCodes.map(code=><option value={code} key={code}>{code}</option>)}</select></label>}<label>Количество<input name="ordered_quantity" type="number" min="0.001" step="0.001" required/></label><label>Ед. изм.<select name="uom" defaultValue="piece"><option value="piece">Штуки</option><option value="box">Коробки</option><option value="pallet">Паллеты</option></select></label>{permissions["prices.purchase.view"]&&<label>Закупочная цена за единицу<input name="unit_price" type="number" min="0" step="0.0001"/></label>}<PendingSubmitButton pendingText="Выполняем…" className="primary" type="submit">Добавить</PendingSubmitButton>
        </form></details>}{canEdit&&shipment.type==="import"&&!availableProducts.length&&<p className="form-help">У этого поставщика нет активных товаров. Сначала привяжите товары в карточке поставщика или товара.</p>}
        {/* Positions like the goods table of a receipt in 1C: name, quantity, unit, price and sum; the fields to change
            a line open under it by ✎ (owner 17.12.2026). Grouped by vehicle and order, with subtotals and a total. */}
        <div className={`shipment-item-list items-compact${canPrice?"":" no-price"}`}>
          {visibleItems.length>0&&<div className="item-row item-head" aria-hidden="true"><span>№</span><span>Товар</span><span className="num">Кол-во</span><span>Ед.</span>{canPrice&&<><span className="num">Цена</span><span className="num">Сумма</span></>}<span/></div>}
          {itemGroups.map(group=>{const truck=(transports??[]).find(t=>t.id===group.transportId);const pieces=group.lines.reduce((sum,line)=>sum+Number(line.ordered_quantity),0);return <Fragment key={`${group.transportId}|${group.orderCode}`}>
          {(multiOrder||(transports??[]).length>0)&&<h3 className="shipment-item-group">{truck?`Автомобиль №${truck.sequence_no}`:"Не распределено"}{multiOrder?` · ${group.orderCode?`заказ ${group.orderCode}`:"без заказа"}`:""}<small>{group.lines.length} поз. · {pieces.toLocaleString("ru-RU")} ед.{canPrice&&group.lines.some(line=>line.unit_price!==null)?` · ${moneyTotal(group.lines)}`:""}</small></h3>}
          {group.lines.map((item)=>{const product=one(item.product);const received=item.received_quantity!=null;const number=++lineNumber;const price=item.unit_price===null?null:Number(item.unit_price);const code=one(item.item_currency)?.code??"";
          const cells=<><span className="item-no">{number}</span><span className="item-name"><strong>{name(product?.name)}</strong><small>{product?.internal_sku} · {product?.brand||"Без бренда"}{received?` · принято ${Number(item.received_quantity).toLocaleString("ru-RU")}`:""}</small></span>
            <span className="num" data-label="Кол-во">{Number(item.ordered_quantity).toLocaleString("ru-RU")}</span><span data-label="Ед.">{UNIT_SHORT[item.uom]??item.uom}</span>
            {canPrice&&<><span className="num" data-label="Цена">{price===null?"—":price.toLocaleString("ru-RU",{maximumFractionDigits:4})}</span><span className="num" data-label="Сумма">{price===null?"—":`${money(price*Number(item.ordered_quantity))}${code&&code!==currency?.code?` ${code}`:""}`}</span></>}</>;
          return canEdit?<details className="item-line" key={item.id}><summary className="item-row">{cells}<span className="item-edit" title="Изменить позицию" aria-label="Изменить позицию">✎</span></summary><div className="item-edit-panel">
          {canEdit&&(multiOrder||item.order_code)&&<form action={setShipmentItemOrder} className="inline-item-form"><input type="hidden" name="shipment_id" value={shipment.id}/><input type="hidden" name="item_id" value={item.id}/><label>Заказ<select name="order_code" defaultValue={item.order_code??""}><option value="">без заказа</option>{[...new Set([...orderCodes,...(item.order_code?[item.order_code]:[])])].map(code=><option value={code} key={code} disabled={!orderCodes.includes(code)}>{code}</option>)}</select></label><PendingSubmitButton pendingText="Сохраняем…" className="ghost compact" type="submit">Сохранить заказ</PendingSubmitButton></form>}
          {canEdit&&received&&<div className="shipment-item-actions">
            {permissions["prices.purchase.view"]&&<form action={updateShipmentItem} className="inline-item-form"><input type="hidden" name="shipment_id" value={shipment.id}/><input type="hidden" name="item_id" value={item.id}/><input type="hidden" name="quantity" value={Number(item.ordered_quantity)}/><label>Закупочная цена<input name="unit_price" type="number" min="0" step="0.0001" defaultValue={item.unit_price??""}/></label><PendingSubmitButton pendingText="Выполняем…" className="ghost compact" type="submit">Обновить цену</PendingSubmitButton></form>}
            <p className="form-help">Позиция принята на склад: количество, автомобиль и удаление больше не меняются.</p>
          </div>}
          {canEdit&&!received&&<div className="shipment-item-actions">
            <form action={updateShipmentItem} className="inline-item-form"><input type="hidden" name="shipment_id" value={shipment.id}/><input type="hidden" name="item_id" value={item.id}/><label>Количество<input name="quantity" type="number" min="0.001" step="0.001" defaultValue={Number(item.ordered_quantity)} required/></label>{permissions["prices.purchase.view"]&&<label>Закупочная цена<input name="unit_price" type="number" min="0" step="0.0001" defaultValue={item.unit_price??""}/></label>}<PendingSubmitButton pendingText="Выполняем…" className="ghost compact" type="submit">Обновить</PendingSubmitButton></form>
            {!!transports?.length&&<form action={allocateShipmentItem} className="inline-item-form allocation-form"><input type="hidden" name="shipment_id" value={shipment.id}/><input type="hidden" name="item_id" value={item.id}/><label>Распределить<select name="transport_id" required defaultValue=""><option value="" disabled>Выберите автомобиль</option>{transports.filter((option)=>option.id!==item.shipment_transport_id&&option.status!=="cancelled"&&option.status!=="unloaded").map((option)=><option value={option.id} key={option.id}>Автомобиль №{option.sequence_no}</option>)}</select></label><label>Количество<input name="quantity" type="number" min="0.001" max={Number(item.ordered_quantity)} step="0.001" defaultValue={Number(item.ordered_quantity)} required/></label><PendingSubmitButton pendingText="Выполняем…" className="primary compact" type="submit">Распределить</PendingSubmitButton></form>}
            <form action={deleteShipmentItem}><input type="hidden" name="shipment_id" value={shipment.id}/><input type="hidden" name="item_id" value={item.id}/><PendingSubmitButton pendingText="Выполняем…" className="text-danger" type="submit">Удалить</PendingSubmitButton></form>
          </div>}
        </div></details>:<div className="item-line item-row" key={item.id}>{cells}<span/></div>;})}</Fragment>;})}
          {visibleItems.length>0&&<div className="item-row item-total"><span/><strong>Итого</strong><span className="num">{visibleItems.reduce((sum,item)=>sum+Number(item.ordered_quantity),0).toLocaleString("ru-RU")}</span><span/>{canPrice&&<><span/><strong className="num">{visibleItems.some(item=>item.unit_price!==null)?moneyTotal(visibleItems):"—"}</strong></>}<span/></div>}
          {!visibleItems.length&&<div className="empty-state">Позиции ещё не добавлены.</div>}</div>
      </section></>
      <QuantityProvenancePanel shipmentId={shipment.id}/>
      <>
      <section className="panel admin-section"><div className="panel-heading"><div><p className="eyebrow">Расчёт по данным товаров</p><h2>Загрузка поставки</h2></div><span className="page-count">{visibleItems.length} позиций</span></div>
        <div className="load-summary-grid">
          <article className="summary-card"><p>Вес нетто</p><strong>{loadNumber(loadSummary.netWeightKg)} кг</strong><small>сумма по всем позициям</small></article>
          <article className="summary-card"><p>Брутто с коробами и паллетами</p><strong>{loadNumber(loadSummary.grossWithPalletsKg)} кг</strong><small>сумма по всем позициям</small></article>
          <article className="summary-card"><p>Штуки</p><strong>{loadNumber(loadSummary.pieces)}</strong><small>базовых единиц товара</small></article>
          <article className="summary-card"><p>Короба</p><strong>{loadNumber(loadSummary.boxes)}</strong><small>расчёт по упаковке</small></article>
          <article className="summary-card"><p>Паллеты</p><strong>{loadNumber(loadSummary.pallets)}</strong><small>расчёт по упаковке</small></article>
        </div>
        {loadGroups.length>0&&<div className="load-vehicle-list">{loadGroups.map(group=>{const total=sumShipmentLoadLines(group.lines);return <article key={group.id}><strong>{group.label}</strong><span>{loadNumber(total.pieces)} шт.</span><span>{loadNumber(total.boxes)} кор.</span><span>{loadNumber(total.pallets)} пал.</span><span>нетто {loadNumber(total.netWeightKg)} кг</span><span>брутто {loadNumber(total.grossWithPalletsKg)} кг</span></article>;})}</div>}
        {!visibleItems.length&&<div className="empty-state">Добавьте товары, чтобы увидеть расчёт загрузки.</div>}
        {loadSummary.warnings.length>0&&<div className="setup-notice"><strong>Есть неполные данные:</strong> проверьте выделенные позиции и заполните упаковку в карточках товаров.</div>}
        <p className="form-help">Эти же количества и веса используются при формировании CMR, ТТН, упаковочного листа и экспортного Excel. Контроль превышения грузоподъёмности включится после добавления допустимого веса в карточку автомобиля.</p>
      </section>
      {loadSummary.lines.length>0&&<Fold id={loadLinesId} defaultOpen={loadSummary.warnings.length>0} open={foldOpen(folds,loadLinesId,loadSummary.warnings.length>0)} eyebrow="Загрузка" title="Строки загрузки"
        summary={`${loadSummary.lines.length} строк · штуки, короба, паллеты и вес по каждой позиции`}
        alert={loadSummary.warnings.length?<span className="status warning">неполные данные: {loadSummary.lines.filter(line=>line.warnings.length).length}</span>:undefined}>
        <div className="import-table-wrap fold-table"><table className="import-table"><thead><tr><th>Автомобиль</th><th>Товар</th><th>Внесено</th><th>Штук</th><th>Коробов</th><th>Паллет</th><th>Нетто, кг</th><th>Брутто, кг</th></tr></thead><tbody>{loadSummary.lines.map(line=>{const item=itemById.get(line.itemId);const product=one(item?.product);const transport=one(item?.transport);return <tr className={line.warnings.length?"has-error":""} key={line.itemId}><td>{transport?`№${transport.sequence_no}`:"Не распределено"}</td><td><strong>{product?.internal_sku}</strong><br/><small>{name(product?.name)}</small>{line.warnings.length>0&&<span className="load-warning-text">{line.warnings.join(" · ")}</span>}</td><td>{loadNumber(line.quantity)} {uomLabel[line.uom]??line.uom}</td><td>{loadNumber(line.pieces)}</td><td>{loadNumber(line.boxes)}</td><td>{loadNumber(line.pallets)}</td><td>{loadNumber(line.netWeightKg)}</td><td>{loadNumber(line.grossWithPalletsKg)}</td></tr>;})}</tbody></table></div>
      </Fold>}
      </>
      <ShipmentTransportsPanel shipmentId={shipment.id} transports={transports??[]} receivedIds={[...receivedTransports]} canEdit={canEdit} canReceive={!!permissions["inventory.receive"]&&shipment.type==="import"} loadLines={loadSummary.lines} operation={cargoOperation(shipment.type)}/>
    <>
    {notices.extract==="1"&&permissions["source_documents.extract"]&&<AutoExtractAfterImport shipmentId={shipment.id}/>}
    <div className="docs-tab-toolbar"><DocumentSearchBox/>
      {permissions["source_documents.extract"]&&<form action={extractShipmentSourcesAction}><input type="hidden" name="shipment_id" value={shipment.id}/><PendingSubmitButton className="primary compact" pendingText="Распознаём…">Распознать и сверить</PendingSubmitButton></form>}
      <Link className="ghost button-link compact" href={`/shipments/${shipment.id}/reconcile`}>Сверка поставки</Link></div>
    <ShipmentDocumentsOverview shipmentId={shipment.id}/>
    <ShipmentDocumentCheckPanel shipmentId={shipment.id} fold={documentFold("shipdocs.check")} notice={notices.check_error?{kind:"error",message:notices.check_error}:notices.check_success?{kind:"success",message:notices.check_success}:undefined}/>
    <ShipmentSourceDocumentsPanel showDocumentList listFold={documentFold("shipdocs.list")} readingFold={documentFold("shipdocs.reading")} readiness={documentReadiness} shipmentId={shipment.id} notice={notices.source_error?{kind:"error",message:notices.source_error}:notices.source_success?{kind:"success",message:notices.source_success}:undefined}/>
    {canGenerate&&<Fold id="shipment.generate" group={SHIPMENT_DOCUMENTS_GROUP} className="fold-flat" defaultOpen={false} open={openDocumentBlock==="shipment.generate"} title="Сформировать документы перевозки"
      summary={`${documentReadiness?`данные готовы: ${readinessDone} из ${documentReadiness.items.length} · `:""}${generationTemplates.length?`шаблонов: ${generationTemplates.length} · ${generationTemplates.slice(0,3).map(template=>template.name).join(", ")}${generationTemplates.length>3?"…":""}`:"нет подходящих утверждённых шаблонов"}`}>
      {generationPreview&&<ShipmentDocumentReadiness result={documentReadiness??undefined} shipmentId={shipment.id} prefetch={embedded?false:undefined} data={generationPreview.data} confirmedSourceFields={generationPreview.confirmedSourceFields}/>}<p className="form-help">Система использует подтверждённые данные из загруженных инвойсов, договор-заявок и транспортных документов.</p><div className="compact-list">{generationTemplates.map(template=>{const type=one(template.type);return <div className="doc-link-row" key={template.id}><div><strong>{template.name}</strong><small>{type?.name_ru??"Документ"} · {template.flow_direction==="input"?"от поставщика":"для покупателя"}</small></div><Link className="primary button-link compact" href={`/templates/${template.id}/generate?shipment=${shipment.id}`}>Сформировать</Link></div>})}{!generationTemplates.length&&<div className="empty-state">Нет подходящих утверждённых DOCX/XLSX-шаблонов для этой поставки.</div>}</div></Fold>}
    <ShipmentDriveFolderPanel shipmentId={shipment.id} ownSearch={false} fold={documentFold("shipdocs.drive")}/>
    </>
    <section className="panel admin-section"><div className="panel-heading"><div><p className="eyebrow">Финансы поставки</p><h2>Расходы</h2></div><span className="page-count">{expenses?.length??0}</span></div>
      {permissions["finance.view"]?<><div className="compact-list">{expenses?.map(expense=>{const expenseCurrency=one(expense.currency);const payee=one(expense.payee);return <article className="operation-history-row" key={expense.id}><div><strong>{expenseType[expense.expense_type]??expense.expense_type}</strong>{expense.document_id && <DocumentActions document={expenseDocuments[expense.document_id]}/>}<small>{expense.incurred_at} · {expense.is_planned?"план":"факт"} · {expense.status}</small></div><strong>{Number(expense.amount).toLocaleString("ru-RU")} {expenseCurrency?.code}</strong><small>{payee?.short_name||payee?.legal_name||"Получатель не указан"}</small></article>})}{!expenses?.length&&<div className="empty-state">Расходов по этой поставке пока нет.</div>}</div><div className="panel-footer-actions"><Link className="primary button-link" href={`/finance?shipment=${shipment.id}`}>Открыть расходы и себестоимость</Link></div></>:<div className="empty-state">Для просмотра расходов требуется право «Финансы: просмотр».</div>}
    </section>
    {/* «Связанные документы» (owner decision 09.12.2026): always present, the tab children go by position. */}
    <ShipmentRelatedDocuments shipmentId={shipment.id} itemIds={visibleItems.map(item=>item.id)} transports={transports??[]} receivedTransportIds={[...receivedTransports]}/>
    <>
    <section className="panel admin-section"><div className="panel-heading"><div><p className="eyebrow">Процесс RVI</p><h2>Этапы поставки</h2></div><span className="page-count">{runs?.filter((run)=>run.status==="completed").length??0} из {runs?.length??0} завершено</span></div>
      <div className="stage-list">{runs?.sort((a,b)=>(one(a.stage)?.sequence_order??0)-(one(b.stage)?.sequence_order??0)).map((run)=>{const stage=one(run.stage);const stageTransport=one(run.transport);return <article className={`stage-row stage-${run.status}`} key={run.id} id={`stage-${run.id}`}>
        <div className="stage-number">{stage?.sequence_order}</div><div className="stage-copy"><strong>{name(stage?.name)}</strong><small>{stage?.scope==="transport"?(stageTransport?`Автомобиль №${stageTransport.sequence_no}`:"По перевозке"):"По поставке"} · {stage?.requirement==="required"?"обязательный":stage?.requirement==="conditional"?"по условию":"необязательный"}</small>{run.status_reason&&<p>{run.status_reason}</p>}</div>
        <span className={`status stage-badge-${run.status}`}>{stageStatus[run.status]??run.status}</span>
        {canEdit&&<form action={changeStageStatus} className="stage-action"><input type="hidden" name="run_id" value={run.id}/><input type="hidden" name="shipment_id" value={shipment.id}/><select name="status" defaultValue={run.status}><option value="pending">Ожидает</option><option value="in_progress">В работе</option><option value="completed">Завершён</option><option value="blocked">Заблокирован</option><option value="skipped">Пропущен</option><option value="not_applicable">Не требуется</option></select><input name="reason" placeholder="Причина, если требуется"/><PendingSubmitButton pendingText="Выполняем…" className="ghost compact" type="submit">Сохранить</PendingSubmitButton></form>}
      </article>;})}</div>
    </section>
    <ShipmentActualDatesPanel shipmentId={shipment.id} shipmentStatus={shipment.status}/>
    </>
    <section className="panel admin-section"><div className="panel-heading"><div><p className="eyebrow">Хронология</p><h2>История поставки</h2></div><span className="page-count">{stageHistory?.length??0}</span></div>
      <div className="operation-history-list">
        <article className="operation-history-row"><time>{new Intl.DateTimeFormat("ru-RU",{dateStyle:"medium",timeStyle:"short"}).format(new Date(shipment.created_at))}</time><div><strong>Поставка создана</strong><small>{shipment.shipment_number}</small></div></article>
        {stageHistory?.map(event=>{const run=one(event.run);const historyStage=one(run?.stage);const historyTransport=one(run?.transport);const changedBy=one(event.user);return <article className="operation-history-row" key={event.id}><time>{new Intl.DateTimeFormat("ru-RU",{dateStyle:"medium",timeStyle:"short"}).format(new Date(event.created_at))}</time><div><strong>{name(historyStage?.name)}: {stageStatus[event.from_status]??event.from_status} → {stageStatus[event.to_status]??event.to_status}</strong><small>{historyTransport?`Автомобиль №${historyTransport.sequence_no} · `:""}{event.performed_by_name||changedBy?.full_name||"Сотрудник"}{event.reason?` · ${event.reason}`:""}</small></div></article>})}
        {!stageHistory?.length&&<div className="empty-state">Изменений этапов пока не было.</div>}
      </div>
    </section>
    </OperationTabs>
  </section>;
  return embedded?card:<main className="app-shell"><AppSidebar profile={profile} roles={roles} active="shipments"/>{card}</main>;
}
