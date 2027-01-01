import { PendingSubmitButton } from "@/components/pending-submit-button";
import { WorkflowHelp } from "@/components/workflow-help";
import { ObjectDocuments } from "@/components/documents/object-documents";
import Link from "next/link";
import { notFound } from "next/navigation";
import { AppSidebar } from "@/components/app-sidebar";
import { OperationTabs } from "@/components/operation-tabs";
import { requirePageUser } from "@/lib/auth/access";
import { setBatchStatus } from "../actions";
import { cancelExpiryRegrade, regradeBatchExpiry } from "../regrade-actions";
import { ExpiryRegradePanel } from "@/components/inventory/expiry-regrade-panel";
import { otherExpiries, regradeSummary, type BatchRegrades } from "@/lib/inventory/expiry-regrade";
import { Fold, KeyFigures } from "@/components/fold";
import { FoldControls } from "@/components/fold-controls";
import { foldOpen } from "@/lib/ui/folds";
import { foldState } from "@/lib/ui/folds-server";
import { BatchCostRecalculation, type BatchCostPreview } from "@/components/inventory/batch-cost-recalculation";
import { businessDaysRemaining, businessToday } from "@/lib/dates/business-day";
import { remainingShelfLifePct } from "@/lib/shipment-outcome-rules";
import { BY_PRODUCT_CARD, byProductCard, shelfLifeText } from "@/lib/shelf-life/percent";

function one<T>(value:T|T[]|null|undefined){return Array.isArray(value)?value[0]:value??undefined;}
function localName(value:unknown){if(!value||typeof value!=="object")return "—";const row=value as Record<string,unknown>;return String(row.ru??row.en??"—");}
function date(value:string|null|undefined){return value?new Intl.DateTimeFormat("ru-RU", { timeZone: "Asia/Almaty" }).format(new Date(value)):"—";}
function dateTime(value:string){return new Intl.DateTimeFormat("ru-RU", { timeZone: "Asia/Almaty", dateStyle:"medium",timeStyle:"short"}).format(new Date(value));}
function number(value:unknown){const parsed=Number(value);return Number.isFinite(parsed)?new Intl.NumberFormat("ru-RU",{maximumFractionDigits:3}).format(parsed):"—";}

const units:Record<string,string>={piece:"шт.",box:"кор.",layer:"слой",pallet:"пал.",truck:"фура"};
const batchStatuses:Record<string,string>={available:"Доступна",quarantine:"Карантин",blocked:"Заблокирована",depleted:"Израсходована"};
const movementNames:Record<string,string>={receipt:"Приход",transfer:"Перемещение",issue:"Расход FIFO",write_off:"Списание",customer_return:"Возврат от клиента",adjustment:"Корректировка"};
const reservationStatuses:Record<string,string>={active:"Активен",fulfilled:"Исполнен",cancelled:"Отменён"};

export default async function BatchPage({params,searchParams}:{params:Promise<{id:string}>;searchParams:Promise<{tab?:string;panel?:string;error?:string;success?:string}>}){
 const{id}=await params;const notices=await searchParams;const {profile,roles,supabase,permissions:permissions}=await requirePageUser(["inventory.control","prices.purchase.view","costing.batch_recalculate"] as const);
 const{data:batch}=await supabase.from("inventory_batches").select("id,product_id,source_shipment_item_id,batch_number,manufacture_date,expiry_date,received_at,status,status_reason,status_changed_by,status_changed_at,notes,created_by,created_at,updated_at,product:products(id,internal_sku,name,brand,category,shelf_life_days),source_item:shipment_items(id,shipment_id,uom,ordered_quantity,received_quantity,shipment:shipments(id,shipment_number,status,planned_arrival_date,supplier:counterparties!shipments_supplier_id_fkey(id,legal_name,short_name)))").eq("id",id).maybeSingle();if(!batch)notFound();
 const{data:batchCosts}=permissions["prices.purchase.view"]?await supabase.rpc("my_batch_landed_costs",{p_product_id:batch.product_id}):{data:[]};
 const costRow=(batchCosts as {batch_id:string;unit_landed_cost:number|string|null;cost_uom:string|null;cost_currency_code:string|null;cost_basis:string|null}[]|null)?.find(row=>row.batch_id===id);
 const batchCost=costRow?.unit_landed_cost??null;
 const costUnit=costRow?.cost_uom?({piece:"шт.",box:"кор.",layer:"слой",pallet:"пал.",truck:"фура"} as Record<string,string>)[costRow.cost_uom]??costRow.cost_uom:null;
 const{data:costPreview}=permissions["costing.batch_recalculate"]&&permissions["prices.purchase.view"]?await supabase.rpc("batch_cost_recalculation_preview",{p_batch_id:id}):{data:null};
 const[{data:balances},{data:movements},{data:reservations},{data:markingCodes}]=await Promise.all([
  supabase.from("inventory_balances").select("*,warehouse:warehouses(id,code,name,city,country),location:warehouse_locations(id,code,zone)").eq("batch_id",id).order("quantity_on_hand",{ascending:false}),
  supabase.from("inventory_movements").select("id,movement_type,quantity,uom,reference,reason,performed_by_name,shipment_id,created_at,from_warehouse:warehouses!inventory_movements_from_warehouse_id_fkey(id,code,name),to_warehouse:warehouses!inventory_movements_to_warehouse_id_fkey(id,code,name),from_location:warehouse_locations!inventory_movements_from_location_id_fkey(code),to_location:warehouse_locations!inventory_movements_to_location_id_fkey(code)").eq("batch_id",id).order("created_at",{ascending:false}),
  supabase.from("inventory_reservations").select("id,quantity,uom,sale_quantity,remaining_shelf_life_pct,status,is_fefo_override,override_reason,created_at,sale_item:sale_items(id,quantity,uom,sale:sales(id,sale_number,status,planned_shipment_date,customer:counterparties(id,legal_name,short_name)))").eq("batch_id",id).order("created_at",{ascending:false}),
  supabase.from("marking_codes").select("id,code_type,status,applied_at,created_at").eq("batch_id",id).order("created_at",{ascending:false}).limit(100),
 ]);
 // Regrade by expiry (202611280800): the history of the batch and, with inventory.control, the form.
 const{data:regradeData}=await supabase.rpc("batch_expiry_regrades",{p_batch_id:id});
 const regrades=regradeData as BatchRegrades|null;
 const sourceItem=one(batch.source_item);const sourceShipment=one(sourceItem?.shipment);const sourceShipmentId=sourceShipment?.id;
 const{data:links}=sourceShipmentId?await supabase.from("document_links").select("document_id").eq("entity_type","shipment").eq("entity_id",sourceShipmentId).is("removed_at",null):{data:[]};
 const documentIds=[...new Set((links??[]).map(link=>link.document_id))];const{data:documents}=documentIds.length?await supabase.from("documents").select("id,title,document_number,status,document_date,valid_until,type:document_types(name_ru)").in("id",documentIds).is("archived_at",null).order("created_at",{ascending:false}):{data:[]};
 const total=(balances??[]).reduce((sum,row)=>sum+Number(row.quantity_on_hand??0),0);const reserved=(balances??[]).reduce((sum,row)=>sum+Number(row.quantity_reserved??0),0);const available=total-reserved;
 const daysRemaining=businessDaysRemaining(batch.expiry_date);
 const history=[{at:batch.created_at as string,title:"Партия зарегистрирована",detail:batch.batch_number as string},...(batch.updated_at!==batch.created_at?[{at:batch.updated_at as string,title:"Карточка партии обновлена",detail:batchStatuses[batch.status]??batch.status}]:[]),...(batch.status_changed_at?[{at:batch.status_changed_at as string,title:"Изменено состояние партии",detail:batch.status_reason||batchStatuses[batch.status]||batch.status}]:[]),...(movements??[]).map(item=>({at:item.created_at as string,title:movementNames[item.movement_type]??item.movement_type,detail:`${number(item.quantity)} ${units[item.uom]??item.uom} · ${item.reference||item.reason||"без комментария"}`}))].sort((a,b)=>new Date(b.at).getTime()-new Date(a.at).getTime());
 const product=one(batch.product);const supplier=one(sourceShipment?.supplier);
 // The same number as in the list of stock: one decimal, without a production date by the term of the product card.
 const shelfPct=remainingShelfLifePct({expiry_date:batch.expiry_date,manufacture_date:batch.manufacture_date,shelf_life_days:product?.shelf_life_days??null},businessToday());
 const shelfLife={shelf_life_percent:shelfPct==null?null:Math.round(shelfPct*10)/10,manufacture_date:batch.manufacture_date};
 // Design step 2: the key figures stay at the top; the blocks of «Основное» fold, each with its summary; what needs
 // attention is said above the tabs and never folds. The open blocks are the choice remembered on this device.
 const folds=await foldState();const tab=["balances","movements","reservations","source","documents","history"].includes(notices.tab??"")?notices.tab:"main";
 const places=[...new Set((balances??[]).map(row=>one(row.location)?.code??one(row.warehouse)?.code).filter(Boolean))] as string[];
 const activeReservations=reservations?.filter(item=>item.status==="active").length??0;
 const regradeOpen=!!regrades&&(regrades.can_regrade||regrades.regrades.length>0);const expiries=otherExpiries(regrades);
 const statusSummary=[batchStatuses[batch.status]??batch.status,batch.status_changed_at?`изменено ${date(batch.status_changed_at)}`:"не менялось",batch.status_reason].filter(Boolean).join(" · ");
 return <main className="app-shell"><AppSidebar profile={profile} roles={roles} active="inventory"/><section className="workspace admin-workspace">
  <header className="topbar"><div><p className="eyebrow">Карточка партии</p><h1>{batch.batch_number} · {product?.internal_sku||"Товар"}</h1></div><div className="topbar-actions"><span className={`status batch-${batch.status}`}>{batchStatuses[batch.status]??batch.status}</span><Link className="ghost button-link" href="/inventory">К остаткам</Link></div></header>
    <WorkflowHelp section="inventory"/>
  {notices.error&&<div className="login-error admin-message">{notices.error}</div>}{notices.success&&<div className="login-success admin-message">{notices.success}</div>}
  <KeyFigures label="Ключевые цифры партии" items={[
   {label:"В наличии",value:number(total)},
   {label:"Доступно",value:number(available),tone:available<=0&&total>0?"warning":undefined},
   {label:"Резерв",value:number(reserved),note:`активных резервов: ${activeReservations}`},
   {label:"Годен до",value:date(batch.expiry_date),note:`${daysRemaining} дн. · ОСГ ${shelfLifeText(shelfLife)}${byProductCard(shelfLife)?` ${BY_PRODUCT_CARD}`:""}`,tone:daysRemaining<0?"danger":undefined},
   {label:"Мест",value:String(places.length),note:places.slice(0,3).join(", ")+(places.length>3?"…":"")||"нет на остатках"},
  ]}/>
  {["blocked","quarantine"].includes(batch.status)&&<p className="fold-notice fold-notice-danger"><strong>{batch.status==="blocked"?"Партия заблокирована":"Партия на карантине"}.</strong> {batch.status_reason||"Причина не указана."} Отбор из неё невозможен.</p>}
  {daysRemaining<0&&<p className="fold-notice fold-notice-danger"><strong>Срок годности истёк {date(batch.expiry_date)}.</strong> Партию нельзя продавать.</p>}
  {expiries.length>0&&<p className="fold-notice fold-notice-warning"><strong>Важно.</strong> Номер партии {batch.batch_number} есть и со сроком до {expiries.join(", ")} (пересорт по сроку): при отборе сверяйте срок на коробке.</p>}
  <OperationTabs ariaLabel="Разделы карточки партии" activeTab={notices.tab} defaultTab="main" tools={tab==="main"?<FoldControls/>:undefined} tabs={[{id:"main",label:"Основное"},{id:"balances",label:"Размещение",badge:balances?.length??0},{id:"movements",label:"Движения",badge:movements?.length??0},{id:"reservations",label:"Резервы",badge:reservations?.length??0},{id:"source",label:"Поступление",badge:sourceShipment?1:0},{id:"documents",label:"Документы",badge:documents?.length??0},{id:"history",label:"История",badge:history.length}]}>
   <>
   <Fold id="batch.main" defaultOpen open={foldOpen(folds,"batch.main",true)} eyebrow="Партия товара" title="Основные данные"
    summary={[product?localName(product.name):null,product?.brand,batch.manufacture_date?`произведена ${date(batch.manufacture_date)}`:null,`получена ${date(batch.received_at)}`].filter(Boolean).join(" · ")}>
    <div className="operation-facts"><div><small>Товар</small><strong>{product?localName(product.name):"—"}</strong></div><div><small>Артикул</small><strong>{product?.internal_sku||"—"}</strong></div><div><small>Бренд</small><strong>{product?.brand||"—"}</strong></div><div><small>Категория</small><strong>{product?.category||"—"}</strong></div><div><small>Номер партии</small><strong>{batch.batch_number}</strong></div><div><small>Дата производства</small><strong>{date(batch.manufacture_date)}</strong></div><div><small>Срок годности</small><strong>{date(batch.expiry_date)}</strong></div><div><small>Получено</small><strong>{date(batch.received_at)}</strong></div>{permissions["prices.purchase.view"]&&<div><small>Себестоимость единицы</small><strong>{batchCost==null?"не утверждена":`${number(batchCost)} ${costRow?.cost_currency_code??""}${costUnit?` за ${costUnit}`:""}`}</strong>{costRow?.cost_basis==="source_item"&&<small>по прежнему правилу: по первой позиции поставки</small>}</div>}</div>{batch.notes&&<p className="form-help">{batch.notes}</p>}</Fold>
   {costPreview&&<BatchCostRecalculation preview={costPreview as BatchCostPreview}/>}
   <Fold id="batch.status" defaultOpen={false} open={foldOpen(folds,"batch.status",false)} eyebrow="Контроль качества" title="Состояние партии" summary={statusSummary}
    alert={batch.status!=="available"?<span className={`status batch-${batch.status}`}>{batchStatuses[batch.status]??batch.status}</span>:undefined}>
    <div className="operation-facts"><div><small>Состояние</small><strong>{batchStatuses[batch.status]??batch.status}</strong></div><div><small>Изменено</small><strong>{batch.status_changed_at?dateTime(batch.status_changed_at):"не менялось"}</strong></div><div><small>Причина</small><strong>{batch.status_reason||"—"}</strong></div></div>
    {permissions["inventory.control"]&&batch.status!=="depleted"&&<><h3 className="fold-subtitle">Изменить состояние</h3><form action={setBatchStatus} className="reference-form"><input type="hidden" name="batch_id" value={id}/><input type="hidden" name="return_to" value={id}/><label>Новое состояние<select name="status" defaultValue={batch.status==="available"?"blocked":"available"}><option value="available">Доступна к отбору</option><option value="quarantine">Карантин</option><option value="blocked">Заблокирована</option></select></label><label className="wide-field">Причина<input name="reason" placeholder="Обязательна для блокировки и карантина"/></label><PendingSubmitButton pendingText="Выполняем…" className="primary">Сохранить</PendingSubmitButton></form></>}</Fold>
   {regrades&&regradeOpen&&<Fold id="batch.regrades" defaultOpen={false} open={foldOpen(folds,"batch.regrades",false)} eyebrow="Срок годности" title="Пересорт по сроку" summary={regradeSummary(regrades)}
    alert={expiries.length?<span className="status warning">есть и другой срок</span>:undefined}>
    <ExpiryRegradePanel bare batchId={id} expiry={batch.expiry_date} data={regrades} regradeAction={regradeBatchExpiry} cancelAction={cancelExpiryRegrade}
   balances={(balances??[]).map(row=>({id:row.id as string,warehouse:String(one(row.warehouse)?.code??"—"),location:one(row.location)?.code??null,uom:row.uom as string,on_hand:Number(row.quantity_on_hand),reserved:Number(row.quantity_reserved)}))}/></Fold>}
   </>
   <section className="panel admin-section"><div className="panel-heading"><div><p className="eyebrow">Складское размещение</p><h2>Остатки по складам и зонам</h2></div><span className="page-count">{number(total)}</span></div><div className="reference-list">{balances?.map(balance=>{const warehouse=one(balance.warehouse);const location=one(balance.location);return <Link className="reference-row counterparty-row-link" href={`/warehouses/${warehouse?.id}`} key={balance.id}><div><strong>{warehouse?.code||"—"} · {warehouse?localName(warehouse.name):"Склад"}</strong><small>{location?`${location.code} · ${location.zone}`:"Без зоны"}</small></div><div className="tag-list"><span className="reference-tag">В наличии {number(balance.quantity_on_hand)} {units[balance.uom]??balance.uom}</span><span className="reference-tag">Резерв {number(balance.quantity_reserved)}</span></div><span className="reference-meta">Доступно {number(Number(balance.quantity_on_hand)-Number(balance.quantity_reserved))}</span></Link>})}{!balances?.length&&<p className="empty-state">Партия не числится на остатках.</p>}</div></section>
   <section className="panel admin-section"><div className="panel-heading"><div><p className="eyebrow">Складской регистр</p><h2>Движения партии</h2></div><span className="page-count">{movements?.length??0}</span></div><div className="reference-list">{movements?.map(movement=>{const from=one(movement.from_warehouse);const to=one(movement.to_warehouse);return <article className="reference-row" key={movement.id}><div><strong>{movementNames[movement.movement_type]??movement.movement_type} · {number(movement.quantity)} {units[movement.uom]??movement.uom}</strong><small>{from?.code||"—"} → {to?.code||"—"} · {movement.reference||movement.reason||"Без комментария"}</small></div><span className="reference-meta">{dateTime(movement.created_at)}</span></article>})}{!movements?.length&&<p className="empty-state">Движений партии пока нет.</p>}</div><div className="panel-footer-actions"><Link className="ghost button-link" href="/inventory/movements">Открыть журнал движений</Link></div></section>
   <section className="panel admin-section"><div className="panel-heading"><div><p className="eyebrow">Продажи</p><h2>Резервы покупателей</h2></div><span className="page-count">{reservations?.length??0}</span></div><div className="reference-list">{reservations?.map(reservation=>{const item=one(reservation.sale_item);const sale=one(item?.sale);const customer=one(sale?.customer);return <Link className="reference-row counterparty-row-link" href={sale?`/sales/${sale.id}`:"/sales"} key={reservation.id}><div><strong>{sale?.sale_number||"Заказ"} · {customer?.short_name||customer?.legal_name||"Покупатель"}</strong><small>{number(reservation.quantity)} {units[reservation.uom||item?.uom||""]??reservation.uom??item?.uom}{reservation.uom&&item?.uom&&reservation.uom!==item.uom?` = ${number(reservation.sale_quantity)} ${units[item.uom]??item.uom} по заказу`:""} · ОСГ при резерве {reservation.remaining_shelf_life_pct}%</small></div><div className="tag-list">{reservation.is_fefo_override&&<span className="reference-tag accent">Отступление от FEFO</span>}</div><span className="reference-meta">{reservationStatuses[reservation.status]??reservation.status}</span></Link>})}{!reservations?.length&&<p className="empty-state">Резервов по партии нет.</p>}</div></section>
   <section className="panel admin-section"><p className="eyebrow">Происхождение партии</p><h2>Поступление</h2>{sourceShipment?<><div className="operation-facts"><div><small>Поставка</small><strong>{sourceShipment.shipment_number}</strong></div><div><small>Поставщик</small><strong>{supplier?.short_name||supplier?.legal_name||"—"}</strong></div><div><small>Заказано</small><strong>{number(sourceItem?.ordered_quantity)} {units[sourceItem?.uom||""]??sourceItem?.uom}</strong></div><div><small>Принято</small><strong>{number(sourceItem?.received_quantity)} {units[sourceItem?.uom||""]??sourceItem?.uom}</strong></div></div><div className="panel-footer-actions"><Link className="primary button-link" href={`/shipments/${sourceShipment.id}`}>Открыть поставку</Link></div></>:<p className="empty-state">Исходная поставка не указана.</p>}</section>
   <><ObjectDocuments links={sourceShipment?[{type:"shipment",id:sourceShipment.id}]:[]} scope="поставки, из которой пришла партия" tab={`/inventory/${id}?tab=documents`} query={notices} empty={sourceShipment?"К поставке, из которой пришла партия, документы не привязаны.":"Исходная поставка не указана, поэтому документов нет."}
    menus={sourceShipment&&<Link className="ghost button-link" href={`/shipments/${sourceShipment.id}?tab=documents`}>Открыть в поставке</Link>}/>{markingCodes&&markingCodes.length>0&&<section className="panel admin-section"><div className="panel-heading"><div><p className="eyebrow">Маркировка</p><h2>Коды партии</h2></div><span className="page-count">{markingCodes.length}</span></div><div className="tag-list product-flags">{markingCodes.map(code=><span className="reference-tag" key={code.id}>{code.code_type} · {code.status}</span>)}</div></section>}</>
   <section className="panel admin-section"><div className="panel-heading"><div><p className="eyebrow">Хронология</p><h2>История партии</h2></div><span className="page-count">{history.length}</span></div><div className="operation-history-list">{history.map((event,index)=><article className="operation-history-row" key={`${event.at}-${index}`}><time>{dateTime(event.at)}</time><div><strong>{event.title}</strong><small>{event.detail}</small></div></article>)}</div></section>
  </OperationTabs>
 </section></main>;
}
