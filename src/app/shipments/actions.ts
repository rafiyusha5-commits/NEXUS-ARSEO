"use server";

import { createReturn } from "@/lib/agent/shipment-workflow";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/auth/access";
import { placeDocuments } from "@/lib/document-extraction/place-documents";
import { refreshLogistAfterChange } from "@/lib/logist/run";
import { publicErrorMessage, ruleViolationMessage } from "@/lib/errors/public-message";
import { createTransportArguments, readTransportForm, transportChanges } from "@/lib/shipments/transport-form";
import { readReceivingLines } from "@/lib/shipments/receiving-lines";
import { receiptLabelWarnings, type ShipmentExpected } from "@/lib/shipments/expected-batches";
import { readDateChanges } from "@/lib/shipments/date-corrections";
import { palletWeightColumn, validPalletWeight } from "@/lib/shipments/pallet-weight";

export async function updateTransportPalletWeight(formData: FormData) {
  const shipmentId = uuid(formData, "shipment_id");
  const transportId = uuid(formData, "transport_id");
  const operation = text(formData, "cargo_operation");
  const weight = validPalletWeight(text(formData, "pallet_tare_kg"));
  const back = (kind: string, message: string) => `/shipments/${shipmentId}?tab=delivery&${kind}=${encodeURIComponent(message)}#transports`;
  if ((operation !== "purchase" && operation !== "sale") || weight === null) redirect(back("error", "Выберите операцию и вес паллеты от 20 до 25 кг"));
  const { supabase } = await requireUser();
  const { data: transport } = await supabase.from("shipment_transports").select("id").eq("id", transportId).eq("shipment_id", shipmentId).maybeSingle();
  if (!transport) redirect(back("error", "Автомобиль не найден в поставке"));
  const { error } = await supabase.rpc("update_shipment_transport", { p_transport_id: transportId, p_changes: { [palletWeightColumn(operation)]: String(weight) } });
  if (error) redirect(back("error", ruleViolationMessage(error, "Не удалось сохранить вес паллеты")));
  revalidatePath(`/shipments/${shipmentId}`);
  redirect(back("success", "Вес паллеты сохранён для выбранной операции. Документы и приёмка не изменены"));
}

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
function text(formData: FormData, name: string) { const value=formData.get(name); return typeof value==="string"?value.trim():""; }
function uuid(formData: FormData, name: string, required=true) { const value=text(formData,name); if(!value&&!required)return null; if(!uuidPattern.test(value))throw new Error(`Некорректное поле: ${name}`); return value; }

export async function createShipment(formData: FormData) {
  const {profile,supabase}=await requireUser();
  const shipmentType=text(formData,"type");
  const supplierId=uuid(formData,"supplier_id",false);
  const customerId=uuid(formData,"customer_id",false);
  if(!["import","export","domestic_transfer"].includes(shipmentType)) redirect(`/shipments?error=${encodeURIComponent("Выберите тип поставки")}`);
  if(shipmentType==="import"&&!supplierId) redirect(`/shipments?error=${encodeURIComponent("Для импорта выберите поставщика")}`);
  if(shipmentType==="export"&&!customerId) redirect(`/shipments?error=${encodeURIComponent("Для экспорта выберите клиента")}`);
  const {data,error}=await supabase.rpc("create_shipment_with_stages",{
    p_project_code:text(formData,"project_code"),p_type:shipmentType,p_supplier_id:supplierId,p_customer_id:customerId,
    p_route_id:uuid(formData,"route_id"),p_currency_id:uuid(formData,"currency_id"),p_warehouse_id:uuid(formData,"warehouse_id"),
    p_responsible_user_id:text(formData,"responsible_user_id")||profile.id,p_planned_ready_date:text(formData,"planned_ready_date")||null,p_planned_arrival_date:text(formData,"planned_arrival_date")||null,
  });
  if(error||!data) redirect(`/shipments?error=${encodeURIComponent(publicErrorMessage(error,"Не удалось создать поставку."))}`);
  revalidatePath("/shipments"); revalidatePath("/");
  if(formData.get("assistant_workflow")==="1") redirect(createReturn(formData,String(data)));
  redirect(`/shipments/${data}?success=${encodeURIComponent("Поставка создана. Этапы RVI добавлены автоматически.")}`);
}

export async function changeStageStatus(formData: FormData) {
  const {supabase}=await requireUser();
  const runId=uuid(formData,"run_id"); const shipmentId=uuid(formData,"shipment_id");
  const status=text(formData,"status"); const reason=text(formData,"reason");
  if(!["pending","in_progress","blocked","completed","skipped","not_applicable"].includes(status)) redirect(`/shipments/${shipmentId}?error=${encodeURIComponent("Некорректный статус этапа")}`);
  if(["blocked","skipped","not_applicable"].includes(status)&&!reason) redirect(`/shipments/${shipmentId}?error=${encodeURIComponent("Для этого действия укажите причину")}`);
  const {error}=await supabase.rpc("change_shipment_stage_status",{p_run_id:runId,p_status:status,p_reason:reason||null,p_performed_by_name:text(formData,"performed_by_name")||null});
  if(error) redirect(`/shipments/${shipmentId}?error=${encodeURIComponent(publicErrorMessage(error,"Не удалось изменить статус этапа."))}`);
  await refreshLogistAfterChange(supabase,shipmentId!);
  revalidatePath(`/shipments/${shipmentId}`); revalidatePath("/shipments"); revalidatePath("/");
  redirect(`/shipments/${shipmentId}?success=${encodeURIComponent("Статус этапа обновлён")}`);
}

export async function addShipmentItem(formData:FormData){
  const {supabase}=await requireUser(); const shipmentId=uuid(formData,"shipment_id");
  const quantity=Number(text(formData,"ordered_quantity")); const priceText=text(formData,"unit_price");
  if(!Number.isFinite(quantity)||quantity<=0)redirect(`/shipments/${shipmentId}?error=${encodeURIComponent("Количество должно быть больше нуля")}`);
  const price=priceText?Number(priceText):null;
  if(price!==null&&(!Number.isFinite(price)||price<0))redirect(`/shipments/${shipmentId}?error=${encodeURIComponent("Цена не может быть отрицательной")}`);
  const {error}=await supabase.rpc("create_shipment_item",{p_shipment_id:shipmentId,p_product_id:uuid(formData,"product_id"),p_uom:text(formData,"uom")||"piece",p_quantity:quantity,p_unit_price:price,p_currency_id:uuid(formData,"currency_id",false),p_order_code:text(formData,"order_code").slice(0,40)||null});
  if(error)redirect(`/shipments/${shipmentId}?error=${encodeURIComponent(publicErrorMessage(error,"Не удалось добавить товар в поставку."))}`);
  revalidatePath(`/shipments/${shipmentId}`); redirect(`/shipments/${shipmentId}?success=${encodeURIComponent("Позиция добавлена")}`);
}

// The order of a line (variant 1А): one of the codes of the shipment's project code, checked in the database.
export async function setShipmentItemOrder(formData:FormData){
  const {supabase}=await requireUser(); const shipmentId=uuid(formData,"shipment_id");
  const {error}=await supabase.rpc("set_shipment_item_order",{p_item_id:uuid(formData,"item_id"),p_order_code:text(formData,"order_code").slice(0,40)||null});
  if(error)redirect(`/shipments/${shipmentId}?tab=items&error=${encodeURIComponent(publicErrorMessage(error,"Не удалось изменить заказ позиции."))}`);
  revalidatePath(`/shipments/${shipmentId}`); redirect(`/shipments/${shipmentId}?tab=items&success=${encodeURIComponent("Заказ позиции изменён")}`);
}

/** Documents loaded before the truck was known find it by its plate or by their Drive folder (document-truck.ts). */
const placedText=(count:number)=>count?`. Документов привязано к машинам: ${count}`:"";

export async function addShipmentTransport(formData:FormData){
  const {supabase}=await requireUser(); const shipmentId=uuid(formData,"shipment_id");
  const form=readTransportForm(key=>text(formData,key));
  if(!form.ok)redirect(`/shipments/${shipmentId}?tab=delivery&error=${encodeURIComponent(form.error)}#transports`);
  // One transaction in the database: the vehicle with its driver, plates and carrier, its number and its transport stages.
  const {data:sequenceNo,error}=await supabase.rpc("create_shipment_transport",createTransportArguments(String(shipmentId),form.values));
  if(error||!sequenceNo)redirect(`/shipments/${shipmentId}?tab=delivery&error=${encodeURIComponent(ruleViolationMessage(error,"Не удалось добавить автомобиль."))}#transports`);
  const placed=await placeDocuments(supabase,String(shipmentId));
  revalidatePath(`/shipments/${shipmentId}`); redirect(`/shipments/${shipmentId}?tab=delivery&success=${encodeURIComponent(`Автомобиль №${sequenceNo} добавлен${placedText(placed)}`)}#transports`);
}

export async function updateShipmentTransport(formData:FormData){
  const {supabase}=await requireUser(); const shipmentId=uuid(formData,"shipment_id");
  const form=readTransportForm(key=>text(formData,key),formData.has("freight_payee"));
  if(!form.ok)redirect(`/shipments/${shipmentId}?tab=delivery&error=${encodeURIComponent(form.error)}#transports`);
  const {error}=await supabase.rpc("update_shipment_transport",{p_transport_id:uuid(formData,"transport_id"),p_changes:transportChanges(form.values)});
  if(error)redirect(`/shipments/${shipmentId}?tab=delivery&error=${encodeURIComponent(ruleViolationMessage(error,"Не удалось изменить автомобиль."))}#transports`);
  const placed=await placeDocuments(supabase,String(shipmentId));
  revalidatePath(`/shipments/${shipmentId}`); redirect(`/shipments/${shipmentId}?tab=delivery&success=${encodeURIComponent(`Данные автомобиля сохранены${placedText(placed)}`)}#transports`);
}

export async function removeShipmentTransport(formData:FormData){
  const {supabase}=await requireUser(); const shipmentId=uuid(formData,"shipment_id");
  const {error}=await supabase.rpc("remove_shipment_transport",{p_transport_id:uuid(formData,"transport_id")});
  if(error)redirect(`/shipments/${shipmentId}?tab=delivery&error=${encodeURIComponent(ruleViolationMessage(error,"Не удалось удалить автомобиль."))}#transports`);
  revalidatePath(`/shipments/${shipmentId}`); redirect(`/shipments/${shipmentId}?tab=delivery&success=${encodeURIComponent("Автомобиль удалён")}#transports`);
}

export async function allocateShipmentItem(formData:FormData){
  const {supabase}=await requireUser(); const shipmentId=uuid(formData,"shipment_id");
  const quantity=Number(text(formData,"quantity"));
  if(!Number.isFinite(quantity)||quantity<=0)redirect(`/shipments/${shipmentId}?error=${encodeURIComponent("Количество для распределения должно быть больше нуля")}`);
  const {error}=await supabase.rpc("allocate_shipment_item",{p_item_id:uuid(formData,"item_id"),p_transport_id:uuid(formData,"transport_id",false),p_quantity:quantity});
  if(error)redirect(`/shipments/${shipmentId}?error=${encodeURIComponent(ruleViolationMessage(error,"Не удалось распределить товар по перевозкам."))}`);
  revalidatePath(`/shipments/${shipmentId}`); redirect(`/shipments/${shipmentId}?success=${encodeURIComponent("Товар распределён по перевозкам")}`);
}

export async function updateShipmentItem(formData:FormData){
  const {supabase}=await requireUser(); const shipmentId=uuid(formData,"shipment_id");
  const quantity=Number(text(formData,"quantity")); const priceText=text(formData,"unit_price");
  const price=priceText?Number(priceText):null;
  if(!Number.isFinite(quantity)||quantity<=0)redirect(`/shipments/${shipmentId}?error=${encodeURIComponent("Количество должно быть больше нуля")}`);
  if(price!==null&&(!Number.isFinite(price)||price<0))redirect(`/shipments/${shipmentId}?error=${encodeURIComponent("Цена не может быть отрицательной")}`);
  const {error}=await supabase.rpc("update_shipment_item",{p_item_id:uuid(formData,"item_id"),p_quantity:quantity,p_unit_price:price});
  if(error)redirect(`/shipments/${shipmentId}?error=${encodeURIComponent(ruleViolationMessage(error,"Не удалось обновить позицию поставки."))}`);
  revalidatePath(`/shipments/${shipmentId}`); redirect(`/shipments/${shipmentId}?success=${encodeURIComponent("Позиция обновлена")}`);
}

export async function deleteShipmentItem(formData:FormData){
  const {supabase}=await requireUser(); const shipmentId=uuid(formData,"shipment_id");
  const {error}=await supabase.rpc("delete_shipment_item",{p_item_id:uuid(formData,"item_id")});
  if(error)redirect(`/shipments/${shipmentId}?error=${encodeURIComponent(ruleViolationMessage(error,"Не удалось удалить позицию поставки."))}`);
  revalidatePath(`/shipments/${shipmentId}`); redirect(`/shipments/${shipmentId}?success=${encodeURIComponent("Позиция удалена")}`);
}

export async function changeShipmentTransportStatus(formData:FormData){
  const {supabase}=await requireUser(); const shipmentId=uuid(formData,"shipment_id");
  const status=text(formData,"status");
  if(!["planned","loading","in_transit","at_customs","arrived","unloaded","cancelled"].includes(status))redirect(`/shipments/${shipmentId}?tab=delivery&error=${encodeURIComponent("Некорректный статус перевозки")}#transports`);
  const {error}=await supabase.rpc("change_shipment_transport_status",{p_transport_id:uuid(formData,"transport_id"),p_status:status});
  if(error)redirect(`/shipments/${shipmentId}?tab=delivery&error=${encodeURIComponent(ruleViolationMessage(error,"Не удалось изменить статус перевозки."))}#transports`);
  await refreshLogistAfterChange(supabase,shipmentId!);
  revalidatePath(`/shipments/${shipmentId}`); redirect(`/shipments/${shipmentId}?tab=delivery&success=${encodeURIComponent("Статус перевозки обновлён")}#transports`);
}

export async function changeShipmentOperationalState(formData:FormData){
  const {supabase}=await requireUser(); const shipmentId=uuid(formData,"shipment_id");
  const action=text(formData,"operation"); const reason=text(formData,"reason");
  if(!["hold","resume","cancel"].includes(action))redirect(`/shipments/${shipmentId}?error=${encodeURIComponent("Некорректное действие с поставкой")}`);
  if(["hold","cancel"].includes(action)&&!reason)redirect(`/shipments/${shipmentId}?error=${encodeURIComponent("Укажите причину")}`);
  const {error}=await supabase.rpc("change_shipment_operational_state",{p_shipment_id:shipmentId,p_action:action,p_reason:reason||null});
  if(error)redirect(`/shipments/${shipmentId}?error=${encodeURIComponent(publicErrorMessage(error,"Не удалось изменить состояние поставки."))}`);
  revalidatePath(`/shipments/${shipmentId}`); revalidatePath("/shipments"); revalidatePath("/");
  const messages:Record<string,string>={hold:"Поставка приостановлена",resume:"Поставка возобновлена",cancel:"Поставка отменена"};
  redirect(`/shipments/${shipmentId}?success=${encodeURIComponent(messages[action])}`);
}

// Reopening needs shipments.view, shipments.reopen and a reason; the database checks them and returns the closing stage to work.
export async function reopenShipment(formData:FormData){
  const {supabase}=await requireUser(); const shipmentId=uuid(formData,"shipment_id"); const reason=text(formData,"reason");
  if(!reason)redirect(`/shipments/${shipmentId}?error=${encodeURIComponent("Укажите причину повторного открытия")}`);
  const {error}=await supabase.rpc("reopen_shipment",{p_shipment_id:shipmentId,p_reason:reason});
  if(error)redirect(`/shipments/${shipmentId}?error=${encodeURIComponent(ruleViolationMessage(error,"Не удалось открыть поставку повторно."))}`);
  revalidatePath(`/shipments/${shipmentId}`); revalidatePath("/shipments"); revalidatePath("/");
  redirect(`/shipments/${shipmentId}?tab=stages&success=${encodeURIComponent("Поставка открыта повторно: этап «Закрытие поставки» снова в работе")}`);
}

export async function receiveShipmentTransport(formData:FormData){
  const {profile,supabase}=await requireUser();
  const shipmentId=uuid(formData,"shipment_id");
  const transportId=uuid(formData,"transport_id");
  let lines: ReturnType<typeof readReceivingLines>;
  try { lines=readReceivingLines(formData); }
  catch (error) { redirect(`/shipments/${shipmentId}/receiving?transport=${transportId}&error=${encodeURIComponent(error instanceof Error ? error.message : "Проверьте партии приёмки")}`); }
  const {data:transport}=await supabase.from("shipment_transports").select("id").eq("id",transportId).eq("shipment_id",shipmentId).maybeSingle();
  if(!transport) redirect(`/shipments/${shipmentId}?error=${encodeURIComponent("Автомобиль не найден в поставке")}`);
  const locationId=uuid(formData,"location_id",false);
  const performedByName=text(formData,"performed_by_name")||profile.full_name;
  // With batches of the packing list filled in, the database needs the confirmation that the expiries were compared with the boxes.
  const {error}=await supabase.rpc("receive_shipment_transport_checked",{
    p_transport_id:transportId,
    p_location_id:locationId,
    p_lines:lines,
    p_performed_by_name:performedByName,
    p_notes:text(formData,"notes")||null,
    p_expiry_checked:text(formData,"expiry_checked")==="on",
  });
  if(error){
    redirect(`/shipments/${shipmentId}/receiving?transport=${transportId}&error=${encodeURIComponent(ruleViolationMessage(error,"Не удалось провести приёмку автомобиля."))}`);
  }
  revalidatePath(`/shipments/${shipmentId}`);
  revalidatePath(`/shipments/${shipmentId}/receiving`);
  revalidatePath("/inventory");
  revalidatePath("/inventory/movements");
  revalidatePath("/shipments");
  revalidatePath("/");
  // Labels printed in advance that the receipt did not bind (202611280700) are named, so they are reprinted now.
  const {data:expected}=await supabase.rpc("shipment_expected_batches",{p_shipment_id:shipmentId});
  const labels=expected&&transportId?receiptLabelWarnings(expected as ShipmentExpected,transportId):"";
  redirect(`/shipments/${shipmentId}?success=${encodeURIComponent(`Автомобиль принят. Партии и остатки зарегистрированы.${labels?` ${labels}`:""}`)}`);
}

// Real dates of an executed shipment (shipments.backdate): only changed days are sent, with a mandatory reason.
export async function correctShipmentDates(formData: FormData) {
  const shipmentId=uuid(formData,"shipment_id");
  const back=(kind:"error"|"success",message:string)=>`/shipments/${shipmentId}?tab=stages&${kind}=${encodeURIComponent(message)}#actual-dates`;
  const reason=text(formData,"reason");
  if(!reason) redirect(back("error","Укажите причину исправления дат"));
  let parsed:ReturnType<typeof readDateChanges>;
  try { parsed=readDateChanges(formData.entries()); }
  catch(error) { redirect(back("error",error instanceof Error?error.message:"Проверьте даты")); }
  if(!parsed.count) redirect(back("error","Даты не изменены"));
  const {supabase}=await requireUser();
  const {data,error}=await supabase.rpc("correct_shipment_dates",{p_shipment_id:shipmentId,p_changes:parsed.changes,p_reason:reason});
  if(error) redirect(back("error",ruleViolationMessage(error,"Не удалось исправить даты поставки.")));
  revalidatePath(`/shipments/${shipmentId}`); revalidatePath(`/shipments/${shipmentId}/report`);
  const changed=Number((data as {changed?:number}|null)?.changed??0);
  redirect(back("success",changed?`Фактические даты исправлены: ${changed}`:"Даты совпадают с записанными, изменений нет"));
}
