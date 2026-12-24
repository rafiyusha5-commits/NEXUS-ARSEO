"use server";

import { revalidatePath } from "next/cache";
import { redirect, unstable_rethrow } from "next/navigation";
import { requireUser } from "@/lib/auth/access";
import { PublicError, ruleViolationMessage } from "@/lib/errors/public-message";
import { businessToday } from "@/lib/dates/business-day";
import { financeHref, parseJob } from "@/lib/finance/expense-groups";
import { describeNationalBankLoad, loadNationalBankDays, nationalBankPeriod, type LoadResult } from "@/lib/finance/national-bank-rates";

const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
function val(d:FormData,k:string){const v=d.get(k);return typeof v==="string"?v.trim():"";}
function uid(d:FormData,k:string,required=true){const v=val(d,k);if(!v&&!required)return null;if(!UUID.test(v))throw new PublicError(`Проверьте поле ${k}`);return v;}
function num(d:FormData,k:string){const n=Number(val(d,k));if(!Number.isFinite(n))throw new PublicError(`Проверьте поле ${k}`);return n;}
// Where the form stood (the forms send at_*): the answer comes to the same shipment, card or panel. Only these keys and
// known values get into the address.
type Place=Parameters<typeof financeHref>[0];
function place(d:FormData):Place{const id=(k:string)=>{const v=val(d,k);return UUID.test(v)?v:null;};const panel=val(d,"at_panel");
 return{shipment:id("at_shipment"),expense:id("at_expense"),cost:id("at_cost"),panel:panel==="new"||panel==="rates"||panel==="cost"?panel:null,back:panel==="rates"?id("at_back"):null};}
function go(message:string,at:Place,error=false){const href=financeHref(at);redirect(`${href}${href.includes("?")?"&":"?"}${error?"error":"success"}=${encodeURIComponent(message)}`);}
// A done thing opens the next one of the list (at_next, src/lib/finance/expense-groups.ts), a refusal leaves the same card.
function done(text:string,d:FormData){const at=place(d),next=parseJob(val(d,"at_next"));
 if(!next||(next!=="list"&&next.id===(next.kind==="cost"?at.cost:at.expense)))go(text,at);
 else if(next==="list")go(text,{shipment:at.shipment});
 else go(`${text}. ${next.kind==="cost"?"Дальше — себестоимость":"Открыт следующий расход"}`,{shipment:at.shipment,[next.kind]:next.id});}
// go() redirects by throwing, and every action calls it inside its try block: let that through, otherwise each
// success would be reported as a failure. Business rules of the costing RPCs ("Укажите причину отмены") are shown as written.
function message(e:unknown){unstable_rethrow(e);return ruleViolationMessage(e);}

export async function addRate(d:FormData){try{const{supabase}=await requireUser();const{error}=await supabase.rpc("add_exchange_rate",{p_base_currency_id:uid(d,"base_currency_id"),p_quote_currency_id:uid(d,"quote_currency_id"),p_rate:num(d,"rate"),p_source:val(d,"source"),p_source_name:val(d,"source_name")||null,p_rate_date:val(d,"rate_date")});if(error)throw error;revalidatePath("/finance");go("Курс добавлен",place(d));}catch(e){go(message(e),place(d),true);}}
// The database checks the right again when saving; here it is asked first so that nobody else makes the server download.
export async function loadOfficialRates(d:FormData){try{const{supabase}=await requireUser();
 const{data:can,error:rights}=await supabase.rpc("my_permissions",{p_codes:["finance.manage"]});if(rights)throw rights;
 if(!((can??[]) as string[]).includes("finance.manage"))throw new PublicError("Нет права управлять курсами валют");
 const days=nationalBankPeriod(val(d,"from"),val(d,"to"),businessToday());
 const{data:currencies,error:list}=await supabase.from("currencies").select("code").eq("is_active",true).neq("code","KZT").order("code");if(list)throw list;
 const codes=(currencies??[]).map(c=>c.code as string);if(!codes.length)throw new PublicError("В Nexus нет валют, кроме тенге");
 const{rates,failed}=await loadNationalBankDays(days,codes);if(!rates.length)throw new PublicError(describeNationalBankLoad(null,failed));
 const{data,error}=await supabase.rpc("load_national_bank_rates",{p_rates:rates});if(error)throw error;
 revalidatePath("/finance");go(describeNationalBankLoad(data as LoadResult,failed,codes.filter(code=>!rates.some(r=>r.code===code))),place(d));}catch(e){go(message(e),place(d),true);}}
// The card of the new expense opens: its next step, spreading over the goods, is there.
// Created confirmed, with a document of the shipment only (owner 20.12.2026: «черновики не нужны»; create_confirmed_expense).
export async function createExpense(d:FormData){try{const{supabase}=await requireUser();const{data,error}=await supabase.rpc("create_confirmed_expense",{p_shipment_id:uid(d,"shipment_id"),p_expense_type:val(d,"expense_type"),p_payee_counterparty_id:uid(d,"payee_counterparty_id",false),p_amount:num(d,"amount"),p_currency_id:uid(d,"currency_id"),p_incurred_at:val(d,"incurred_at"),p_is_planned:val(d,"is_planned")==="true",p_document_id:uid(d,"document_id",false),p_notes:val(d,"notes")||null});if(error)throw error;revalidatePath("/finance");go("Расход создан и подтверждён",{...place(d),panel:null,expense:data as string});}catch(e){go(message(e),place(d),true);}}
async function simpleRpc(d:FormData,name:string,arg:string,success:string){try{const{supabase}=await requireUser();const{error}=await supabase.rpc(name,{[arg]:uid(d,arg)});if(error)throw error;revalidatePath("/finance");done(success,d);}catch(e){go(message(e),place(d),true);}}
export async function confirmExpense(d:FormData){return simpleRpc(d,"confirm_expense","p_expense_id","Расход подтверждён");}
export async function payExpense(d:FormData){return simpleRpc(d,"mark_expense_paid","p_expense_id","Оплата отмечена");}
async function reasonRpc(d:FormData,name:string,success:string){try{const{supabase}=await requireUser();const reason=val(d,"reason");if(!reason)throw new PublicError("Укажите причину");if(reason.length>500)throw new PublicError("Причина длиннее 500 символов");const{error}=await supabase.rpc(name,{p_expense_id:uid(d,"p_expense_id"),p_reason:reason});if(error)throw error;revalidatePath("/finance");go(success,place(d));}catch(e){go(message(e),place(d),true);}}
export async function cancelExpense(d:FormData){return reasonRpc(d,"cancel_expense","Расход отменён");}
export async function reverseExpense(d:FormData){return reasonRpc(d,"reverse_expense","Расход сторнирован");}
export async function allocateExpense(d:FormData){try{const{supabase}=await requireUser();const{error}=await supabase.rpc("allocate_expense",{p_expense_id:uid(d,"p_expense_id"),p_method:val(d,"method"),p_target_currency_id:uid(d,"target_currency_id")});if(error)throw error;revalidatePath("/finance");done("Расход распределён",d);}catch(e){go(message(e),place(d),true);}}
export async function calculateCost(d:FormData){try{const{supabase}=await requireUser();const{error}=await supabase.rpc("calculate_shipment_cost",{p_shipment_id:uid(d,"shipment_id"),p_target_currency_id:uid(d,"target_currency_id")});if(error)throw error;revalidatePath("/finance");go("Себестоимость рассчитана. Проверьте расчёт и утвердите",{...place(d),panel:null,cost:uid(d,"shipment_id")});}catch(e){go(message(e),place(d),true);}}
export async function approveCost(d:FormData){return simpleRpc(d,"approve_shipment_cost","p_calculation_id","Себестоимость утверждена и записана в партии");}
