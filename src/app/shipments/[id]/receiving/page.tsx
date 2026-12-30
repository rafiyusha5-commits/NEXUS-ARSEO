import { PendingSubmitButton } from "@/components/pending-submit-button";
import { WorkflowHelp } from "@/components/workflow-help";
import { ReceivingItem } from "@/components/shipments/receiving-item";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { AppSidebar } from "@/components/app-sidebar";
import { requirePageUser } from "@/lib/auth/access";
import { receiveShipmentTransport } from "../../actions";
import { receivingRows, type ShipmentExpected } from "@/lib/shipments/expected-batches";
import { loadReceivingPrefill } from "@/lib/shipments/receiving-prefill-load";
import { ReceivingPrefillNote } from "@/components/shipments/receiving-prefill-note";
import { todayIso } from "@/lib/documents/rules";

const transportStatus:Record<string,string>={planned:"Запланирован",loading:"На загрузке",in_transit:"В пути",at_customs:"На таможне",arrived:"Прибыл",unloaded:"Разгружен",cancelled:"Отменён"};
const units:Record<string,string>={piece:"шт.",box:"кор.",layer:"слой",pallet:"пал.",truck:"авто"};
function one<T>(value:T|T[]|null|undefined){return Array.isArray(value)?value[0]:value??undefined;}
function name(value:unknown){if(!value||typeof value!=="object")return "—";const item=value as Record<string,unknown>;return String(item.ru??item.en??"—");}

export default async function ShipmentReceivingPage({params,searchParams}:{
  params:Promise<{id:string}>;
  searchParams:Promise<{transport?:string;error?:string}>;
}){
  const {id}=await params;
  const query=await searchParams;
  if(!query.transport)redirect(`/shipments/${id}`);
  const {profile,roles,supabase,permissions:permissions}=await requirePageUser(["inventory.receive"] as const);
  const {data:shipment,error}=await supabase.from("shipments").select("id,shipment_number,status,is_locked,destination_warehouse_id,warehouse:warehouses(name,code)").eq("id",id).maybeSingle();
  if(error||!shipment)notFound();
  const [{data:transport},{data:items},{data:locations},{data:receipt},{data:expectedData}]=await Promise.all([
    supabase.from("shipment_transports").select("id,shipment_id,sequence_no,status,planned_arrival_date,actual_arrival_date,notes").eq("id",query.transport).eq("shipment_id",id).maybeSingle(),
    supabase.from("shipment_items").select("id,product_id,uom,order_code,ordered_quantity,confirmed_quantity,shipped_quantity,product:products(internal_sku,name,brand)").eq("shipment_id",id).eq("shipment_transport_id",query.transport).order("created_at"),
    supabase.from("warehouse_locations").select("id,code,zone").eq("warehouse_id",shipment.destination_warehouse_id).eq("status","active").order("zone").order("code"),
    supabase.from("shipment_transport_receipts").select("id,received_at,performed_by_name").eq("shipment_transport_id",query.transport).maybeSingle(),
    supabase.rpc("shipment_expected_batches",{p_shipment_id:id}),
  ]);
  // Batches of the packing list (202611280700): their rows are filled in advance.
  const expectedBatches=new Map(((expectedData as ShipmentExpected|null)?.items??[]).map(item=>[item.item_id,item.batches]));
  if(!transport)notFound();
  const warehouse=one(shipment.warehouse);
  const canReceive=permissions["inventory.receive"]&&transport.status==="arrived"&&!receipt&&!shipment.is_locked&&!['on_hold','cancelled','closed'].includes(shipment.status);
  // The warehouse's receiving sheet and the supplier's packing list fill in the form (30.12.2026). Batches entered in
  // advance come first: their labels are already printed.
  const quantityOf=(item:NonNullable<typeof items>[number])=>Number(item.shipped_quantity??item.confirmed_quantity??item.ordered_quantity);
  const prefill=canReceive&&items?.length?await loadReceivingPrefill(supabase,id,transport.id,items.map(item=>({id:item.id,product_id:item.product_id,uom:item.uom,quantity:quantityOf(item),order_code:item.order_code,sku:one(item.product)?.internal_sku??""}))):null;
  const forms=(items??[]).map(item=>{const labelled=receivingRows(quantityOf(item),expectedBatches.get(item.id)??[]);return {item,labelled:labelled.length>0,rows:labelled.length?labelled:prefill?.rows.get(item.id)??[]};});
  return <main className="app-shell"><AppSidebar profile={profile} roles={roles} active="shipments"/><section className="workspace admin-workspace">
    <header className="topbar"><div><p className="eyebrow">Приёмка поставки</p><h1>{shipment.shipment_number} · Автомобиль №{transport.sequence_no}</h1></div><div className="topbar-actions"><span className={`status transport-${transport.status}`}>{transportStatus[transport.status]??transport.status}</span><Link className="ghost button-link" href={`/shipments/${shipment.id}`}>К карточке поставки</Link></div></header>
    <WorkflowHelp section="receiving"/>
    {query.error&&<div className="login-error admin-message">{query.error}</div>}
    {!permissions["inventory.receive"]&&<div className="login-error admin-message">Нет права на приёмку товара.</div>}
    <section className="shipment-summary-grid receiving-summary">
      <article className="summary-card"><p>Склад</p><strong>{warehouse?.code??"—"}</strong><small>{name(warehouse?.name)}</small></article>
      <article className="summary-card"><p>Позиций</p><strong>{items?.length??0}</strong><small>Все позиции нужно принять одним запуском</small></article>
      <article className="summary-card"><p>Прибытие</p><strong>{transport.actual_arrival_date?new Intl.DateTimeFormat("ru-RU", { timeZone: "Asia/Almaty" }).format(new Date(transport.actual_arrival_date)):"—"}</strong><small>{transport.notes||"Без примечания"}</small></article>
    </section>
    {receipt&&<section className="panel admin-section"><div className="login-success admin-message">Автомобиль уже принят {new Intl.DateTimeFormat("ru-RU", { timeZone: "Asia/Almaty", dateStyle:"medium",timeStyle:"short"}).format(new Date(receipt.received_at))}. Исполнитель: {receipt.performed_by_name}.</div></section>}
    {!receipt&&transport.status!=="arrived"&&<div className="setup-notice">Сначала в карточке поставки измените статус автомобиля на <strong>«Прибыл»</strong>.</div>}
    {canReceive&&!!items?.length&&<form action={receiveShipmentTransport} className="panel admin-section receiving-form">
      <input type="hidden" name="shipment_id" value={shipment.id}/><input type="hidden" name="transport_id" value={transport.id}/>
      <div className="panel-heading"><div><p className="eyebrow">Фактические данные</p><h2>Товары и партии</h2></div><span className="page-count">одна транзакция</span></div>
      <p className="form-help">При недостаче, излишке или повреждении обязательно укажите причину. В остаток попадает только принятое количество.</p>
      {prefill&&<ReceivingPrefillNote prefill={prefill} today={todayIso()}/>}
      <div className="receiving-items">{forms.map(({item,labelled,rows})=>{const product=one(item.product);return <ReceivingItem key={item.id} itemId={item.id} expected={quantityOf(item)} unit={units[item.uom]??item.uom} title={`${product?.internal_sku} · ${name(product?.name)}${item.order_code?` · ${item.order_code}`:""}`} batches={rows} labelled={labelled} notes={prefill?.notes.get(item.id)}/>;})}</div>
      <div className="receiving-footer">
        <label>Зона склада<select name="location_id" defaultValue=""><option value="">Без зоны</option>{locations?.map((location)=><option value={location.id} key={location.id}>{location.code} · {location.zone}</option>)}</select></label>
        <label>Исполнитель<input name="performed_by_name" defaultValue={profile.full_name} required/></label>
        <label className="receiving-notes">Примечание<input name="notes" placeholder="Состояние пломбы, температура, акт…"/></label>
        {forms.some(form=>form.rows.length>0)&&<label className="check-label receiving-expiry-check"><input type="checkbox" name="expiry_checked" required/> Сроки годности сверены с маркировкой на коробках, а не взяты из документов</label>}
        <PendingSubmitButton pendingText="Выполняем…" className="primary" type="submit">Завершить приёмку</PendingSubmitButton>
      </div>
    </form>}
    {!receipt&&canReceive&&!items?.length&&<div className="setup-notice">В этом автомобиле нет распределённых товаров.</div>}
  </section></main>;
}
