"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth/access";
import { publicErrorMessage, ruleViolationMessage } from "@/lib/errors/public-message";
import { parseShortageLines, splitResultText } from "@/lib/sales/order-shortage";

const uuidPattern=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
function text(data:FormData,key:string){const value=data.get(key);return typeof value==="string"?value.trim():"";}
function uuid(data:FormData,key:string,required=true){const value=text(data,key);if(!value&&!required)return null;if(!uuidPattern.test(value))throw new Error(`Некорректное поле: ${key}`);return value;}
function number(data:FormData,key:string,required=false){const raw=text(data,key);if(!raw&&!required)return null;const value=Number(raw);if(!Number.isFinite(value))throw new Error(`Некорректное число: ${key}`);return value;}
function orderUrl(id:string,message:string,type:"error"|"success"="success",tab="main"){return `/sales/${id}?tab=${tab}&${type}=${encodeURIComponent(message)}`;}

export async function createCustomerOrder(data:FormData){
  const {supabase}=await requireUser();
  const {data:id,error}=await supabase.rpc("create_customer_order",{
    p_customer_id:uuid(data,"customer_id"),p_contract_id:uuid(data,"contract_id",false),p_warehouse_id:uuid(data,"warehouse_id"),
    p_planned_shipment_date:text(data,"planned_shipment_date"),p_currency_id:uuid(data,"currency_id",false),p_notes:text(data,"notes")||null,
  });
  if(error||!id)redirect(`/sales?error=${encodeURIComponent(publicErrorMessage(error,"Не удалось создать заказ."))}`);
  revalidatePath("/sales");redirect(orderUrl(id,"Заказ создан. Добавьте товары и выполните резервирование."));
}

export async function createHistoricalCustomerOrder(data: FormData) {
  const { supabase } = await requireUser();
  const date = text(data, "shipment_date");
  const reference = text(data, "reference");
  const reason = text(data, "reason");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !reference || reference.length > 200 || !reason || reason.length > 500) {
    redirect(`/sales?error=${encodeURIComponent("Укажите дату, документ-основание и причину исторической продажи.")}`);
  }
  // Database checks the active administrator role and all current personal denies.
  const { data: id, error } = await supabase.rpc("create_historical_customer_order", {
    p_request_id: uuid(data, "request_id"), p_customer_id: uuid(data, "customer_id"),
    p_contract_id: uuid(data, "contract_id", false), p_warehouse_id: uuid(data, "warehouse_id"),
    p_shipment_date: date, p_currency_id: uuid(data, "currency_id"),
    p_reference: reference, p_reason: reason, p_notes: text(data, "notes") || null,
  });
  if (error || !id) redirect(`/sales?error=${encodeURIComponent(ruleViolationMessage(error, "Не удалось создать историческую продажу."))}`);
  revalidatePath("/sales");
  redirect(orderUrl(id, "Историческая продажа создана. Добавьте товары и проверьте партии перед проведением."));
}

// A past ordinary draft becomes a historical sale on its own date; the database checks the role, rights and state.
export async function convertDraftToHistoricalSale(data: FormData) {
  const { supabase } = await requireUser();
  const saleId = uuid(data, "sale_id")!;
  const date = text(data, "expected_date");
  const reference = text(data, "reference");
  const reason = text(data, "reason");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !reference || reference.length > 200 || !reason || reason.length > 500) {
    redirect(orderUrl(saleId, "Укажите документ-основание (до 200 символов) и причину (до 500 символов).", "error", "shipping"));
  }
  const { error } = await supabase.rpc("convert_draft_to_historical_sale", {
    p_sale_id: saleId, p_request_id: uuid(data, "request_id"), p_expected_date: date,
    p_reference: reference, p_reason: reason,
  });
  if (error) redirect(orderUrl(saleId, ruleViolationMessage(error, "Не удалось провести черновик задним числом."), "error", "shipping"));
  revalidatePath(`/sales/${saleId}`);
  revalidatePath("/sales");
  redirect(orderUrl(saleId, "Черновик переведён в продажу задним числом. Зарезервируйте товар, подтвердите и отгрузите заказ.", "success", "shipping"));
}

export async function addCustomerOrderItem(data:FormData){
  const {supabase}=await requireUser();const saleId=uuid(data,"sale_id")!;
  const quantity=number(data,"quantity",true);const required=number(data,"required_shelf_life_pct");const price=number(data,"unit_price");
  // No price: the database takes it from the price list. A price typed by hand needs a reason.
  const reason=text(data,"price_reason")||null;
  if(price!=null&&!reason)redirect(orderUrl(saleId,"Укажите причину ручной цены или оставьте цену пустой, чтобы взять её из прайса.","error","items"));
  const {error}=await supabase.rpc("add_customer_order_item",{p_sale_id:saleId,p_product_id:uuid(data,"product_id"),p_quantity:quantity,p_uom:text(data,"uom"),p_unit_price:price,p_required_shelf_life_pct:required,p_price_reason:price==null?null:reason});
  if(error)redirect(orderUrl(saleId,ruleViolationMessage(error,"Не удалось добавить позицию."),"error","items"));revalidatePath(`/sales/${saleId}`);redirect(orderUrl(saleId,"Позиция добавлена","success","items"));
}

// A line already in the order: recalculate from the price list, or set by hand with a reason (202611180100).
export async function repriceCustomerOrderItem(data:FormData){
  const {supabase}=await requireUser();const saleId=uuid(data,"sale_id")!;
  const {data:result,error}=await supabase.rpc("reprice_customer_order_item",{p_sale_item_id:uuid(data,"sale_item_id")});
  if(error)redirect(orderUrl(saleId,ruleViolationMessage(error,"Не удалось пересчитать цену."),"error","items"));
  const answer=result as {changed?:boolean;quote?:{price?:unknown}}|null;
  revalidatePath(`/sales/${saleId}`);
  if(answer?.changed)redirect(orderUrl(saleId,"Цена пересчитана из прайса","success","items"));
  if(answer?.quote?.price==null)redirect(orderUrl(saleId,"В прайсе по-прежнему нет цены: причина показана в строке заказа. Можно указать цену вручную.","error","items"));
  redirect(orderUrl(saleId,"Цена из прайса не изменилась","success","items"));
}

export async function setCustomerOrderItemPrice(data:FormData){
  const {supabase}=await requireUser();const saleId=uuid(data,"sale_id")!;
  const price=number(data,"unit_price",true);const reason=text(data,"price_reason");
  if(!reason)redirect(orderUrl(saleId,"Укажите причину ручной цены.","error","items"));
  const {error}=await supabase.rpc("set_customer_order_item_price",{p_sale_item_id:uuid(data,"sale_item_id"),p_unit_price:price,p_reason:reason});
  if(error)redirect(orderUrl(saleId,ruleViolationMessage(error,"Не удалось указать цену."),"error","items"));
  revalidatePath(`/sales/${saleId}`);redirect(orderUrl(saleId,"Цена указана вручную","success","items"));
}

export async function reserveOrderItemFefo(data:FormData){
  const {supabase}=await requireUser();const saleId=uuid(data,"sale_id")!;
  const {data:rows,error}=await supabase.rpc("reserve_customer_order_item_fefo",{p_sale_item_id:uuid(data,"sale_item_id")});
  if(error)redirect(orderUrl(saleId,ruleViolationMessage(error,"Не удалось создать резерв по FEFO."),"error","shipping"));revalidatePath(`/sales/${saleId}`);revalidatePath("/inventory");
  redirect(orderUrl(saleId,`Резерв создан по FEFO. Партий: ${Array.isArray(rows)?rows.length:0}`,"success","shipping"));
}

export async function reserveOrderItemOverride(data:FormData){
  const {supabase}=await requireUser();const saleId=uuid(data,"sale_id")!;
  const {error}=await supabase.rpc("reserve_customer_order_item_override",{p_sale_item_id:uuid(data,"sale_item_id"),p_inventory_balance_id:uuid(data,"inventory_balance_id"),p_reason:text(data,"reason")});
  if(error)redirect(orderUrl(saleId,publicErrorMessage(error,"Не удалось зарезервировать выбранную партию."),"error","shipping"));revalidatePath(`/sales/${saleId}`);revalidatePath("/inventory");redirect(orderUrl(saleId,"Выбранная партия зарезервирована с фиксацией отклонения от FEFO","success","shipping"));
}

export async function createGuaranteeLetter(data:FormData){
  const {supabase}=await requireUser();const saleId=uuid(data,"sale_id")!;
  const {error}=await supabase.rpc("create_sale_guarantee_letter",{p_sale_id:saleId,p_notes:text(data,"notes")||null});
  if(error)redirect(orderUrl(saleId,publicErrorMessage(error,"Не удалось сформировать гарантийное письмо."),"error","documents"));revalidatePath(`/sales/${saleId}`);redirect(orderUrl(saleId,"Черновик гарантийного письма сформирован по проблемным партиям","success","documents"));
}

export async function recordHistoricalSaleReceipt(data: FormData) {
  const { supabase } = await requireUser();
  const saleId = uuid(data, "sale_id")!;
  const token = text(data, "expected_token");
  const reason = text(data, "reason");
  if (!/^[0-9a-f]{32}$/.test(token) || reason.length < 10 || reason.length > 2000 || data.get("acknowledged") !== "on") {
    redirect(orderUrl(saleId, "Укажите основание и подтвердите фактическую приёмку без письма и предварительного согласования.", "error", "shipping"));
  }
  const { error } = await supabase.rpc("record_historical_sale_receipt", {
    p_sale_id: saleId, p_request_id: uuid(data, "request_id"), p_expected_token: token,
    p_reason: reason, p_acknowledged: true,
  });
  if (error) redirect(orderUrl(saleId, ruleViolationMessage(error, "Не удалось сохранить факт приёмки."), "error", "shipping"));
  revalidatePath(`/sales/${saleId}`);
  redirect(orderUrl(saleId, "Факт приёмки сохранён. Требование ОСГ и отклонения остались в истории.", "success", "shipping"));
}

export async function changeGuaranteeStatus(data:FormData){
  const {supabase}=await requireUser();const saleId=uuid(data,"sale_id")!;
  const {error}=await supabase.rpc("change_sale_guarantee_status",{p_letter_id:uuid(data,"letter_id"),p_status:text(data,"status")});
  if(error)redirect(orderUrl(saleId,publicErrorMessage(error,"Не удалось изменить статус гарантийного письма."),"error","documents"));revalidatePath(`/sales/${saleId}`);redirect(orderUrl(saleId,"Статус гарантийного письма обновлён","success","documents"));
}

export async function confirmCustomerOrder(data:FormData){
  const {supabase}=await requireUser();const saleId=uuid(data,"sale_id")!;
  const {error}=await supabase.rpc("confirm_customer_order",{p_sale_id:saleId});
  if(error)redirect(orderUrl(saleId,ruleViolationMessage(error,"Не удалось подтвердить заказ."),"error"));revalidatePath(`/sales/${saleId}`);revalidatePath("/sales");redirect(orderUrl(saleId,"Заказ подтверждён"));
}

export async function cancelCustomerOrder(data:FormData){
  const {supabase}=await requireUser();const saleId=uuid(data,"sale_id")!;
  const {error}=await supabase.rpc("cancel_customer_order",{p_sale_id:saleId,p_reason:text(data,"reason")});
  if(error)redirect(orderUrl(saleId,publicErrorMessage(error,"Не удалось отменить заказ."),"error"));revalidatePath(`/sales/${saleId}`);revalidatePath("/sales");revalidatePath("/inventory");redirect(orderUrl(saleId,"Заказ отменён, резерв освобождён"));
}

export async function fulfillCustomerOrder(data: FormData) {
  const { supabase } = await requireUser();
  const saleId = uuid(data, "sale_id")!;
  const { error } = await supabase.rpc("fulfill_customer_order", { p_sale_id: saleId });
  if (error) redirect(orderUrl(saleId, ruleViolationMessage(error, "Не удалось отгрузить заказ."), "error", "shipping"));
  revalidatePath(`/sales/${saleId}`);
  revalidatePath("/sales");
  revalidatePath("/inventory");
  revalidatePath("/inventory/movements");
  redirect(orderUrl(saleId, "Заказ отгружен. Резервы погашены, складские движения записаны.", "success", "shipping"));
}

export async function returnCustomerOrderToPreparation(data: FormData) {
  const { supabase } = await requireUser();
  const saleId = uuid(data, "sale_id")!;
  const { error } = await supabase.rpc("return_customer_order_to_preparation", {
    p_sale_id: saleId, p_reason: text(data, "reason"),
  });
  if (error) redirect(orderUrl(saleId, ruleViolationMessage(error), "error", "shipping"));
  revalidatePath(`/sales/${saleId}`);
  revalidatePath("/sales");
  redirect(orderUrl(saleId, "Заказ возвращён к подготовке. Проверьте резервы и ОСГ, затем подтвердите заказ заново.", "success", "shipping"));
}

// Partial shipment (202612230100): the order keeps what leaves now; the rest goes to a linked order or is closed.
export async function splitCustomerOrder(data: FormData) {
  const { supabase } = await requireUser();
  const saleId = uuid(data, "sale_id")!;
  const lines = parseShortageLines(text(data, "lines"));
  if (!lines) redirect(orderUrl(saleId, "Укажите, по каким товарам уходит не всё количество.", "error", "shipping&panel=partial"));
  const date = text(data, "remainder_date");
  const { data: result, error } = await supabase.rpc("split_customer_order_shortage", {
    p_sale_id: saleId, p_lines: lines, p_remainder_date: /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : null, p_note: text(data, "note") || null,
  });
  if (error) redirect(orderUrl(saleId, ruleViolationMessage(error, "Не удалось разделить заказ."), "error", "shipping&panel=partial"));
  revalidatePath(`/sales/${saleId}`);
  revalidatePath("/sales");
  revalidatePath("/sales/shortages");
  revalidatePath("/inventory");
  redirect(orderUrl(saleId, splitResultText(result), "success", "shipping"));
}

export async function rescheduleCustomerOrder(data: FormData) {
  const { supabase } = await requireUser();
  const saleId = uuid(data, "sale_id")!;
  const { error } = await supabase.rpc("reschedule_customer_order", {
    p_sale_id: saleId, p_date: text(data, "planned_shipment_date") || null, p_reason: text(data, "reason"),
  });
  if (error) redirect(orderUrl(saleId, ruleViolationMessage(error, "Не удалось перенести отгрузку."), "error", "shipping"));
  revalidatePath(`/sales/${saleId}`);
  revalidatePath("/sales");
  redirect(orderUrl(saleId, "Дата отгрузки перенесена", "success", "shipping"));
}

export async function correctCustomerOrderDate(data: FormData) {
  const { supabase } = await requireUser();
  const saleId = uuid(data, "sale_id")!;
  const { error } = await supabase.rpc("correct_customer_order_date", {
    p_sale_id: saleId, p_request_id: uuid(data, "request_id"),
    p_expected_date: text(data, "expected_date") || null,
    p_date: text(data, "planned_shipment_date") || null, p_reason: text(data, "reason"),
  });
  if (error) redirect(orderUrl(saleId, ruleViolationMessage(error, "Не удалось исправить дату."), "error", "shipping"));
  revalidatePath(`/sales/${saleId}`);
  revalidatePath("/sales");
  redirect(orderUrl(saleId, "Дата исправлена с записью в историю. Резервирование и отгрузка не выполнялись.", "success", "shipping"));
}
