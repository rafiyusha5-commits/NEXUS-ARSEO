"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth/access";
import { publicErrorMessage } from "@/lib/errors/public-message";

// Trade spend of customers (202612051000): every check is in the database functions; these only pass the form on.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

function text(data: FormData, key: string) { const value = data.get(key); return typeof value === "string" ? value.trim() : ""; }
function uuid(data: FormData, key: string, required = true) {
  const value = text(data, key);
  if (!value && !required) return null;
  return UUID.test(value) ? value : null;
}
function day(data: FormData, key: string) { const value = text(data, key); return DAY.test(value) ? value : null; }
function amount(data: FormData, key: string) {
  const raw = text(data, key).replace(/\s/g, "").replace(",", ".");
  const value = Number(raw);
  return raw && Number.isFinite(value) ? value : null;
}
// Back to the tab the form was on, keeping the period.
function back(data: FormData, message: string, type: "success" | "error" = "success") {
  const tab = text(data, "tab") || "profit";
  const from = day(data, "return_from"), to = day(data, "return_to"), program = uuid(data, "return_program", false);
  return `/trade-spend?tab=${encodeURIComponent(tab)}${from ? `&from=${from}` : ""}${to ? `&to=${to}` : ""}${program ? `&program=${program}` : ""}&${type}=${encodeURIComponent(message)}`;
}

async function run(data: FormData, rpc: string, args: Record<string, unknown>, done: string, failed: string) {
  const { supabase } = await requireUser();
  const { error } = await supabase.rpc(rpc, args);
  if (error) redirect(back(data, publicErrorMessage(error, failed), "error"));
  revalidatePath("/trade-spend");
  redirect(back(data, done));
}

export async function createTradeTerm(data: FormData) {
  await run(data, "create_trade_term", {
    p_customer_id: uuid(data, "customer_id"), p_kind: text(data, "kind"), p_percent: amount(data, "percent"), p_period: text(data, "period"),
    p_valid_from: day(data, "valid_from"), p_valid_to: day(data, "valid_to"),
    p_contract_reference: text(data, "contract_reference") || null, p_note: text(data, "note") || null,
  }, "Условие сохранено черновиком: его утверждает Директор или Исполнительный директор", "Не удалось сохранить условие.");
}
export async function approveTradeTerm(data: FormData) {
  await run(data, "approve_trade_term", { p_term_id: uuid(data, "term_id") }, "Условие утверждено", "Не удалось утвердить условие.");
}
export async function endTradeTerm(data: FormData) {
  await run(data, "end_trade_term", { p_term_id: uuid(data, "term_id"), p_valid_to: day(data, "valid_to") },
    "Условие закрыто датой", "Не удалось закрыть условие.");
}
export async function cancelTradeTerm(data: FormData) {
  await run(data, "cancel_trade_term", { p_term_id: uuid(data, "term_id"), p_reason: text(data, "reason") }, "Условие отменено", "Не удалось отменить условие.");
}

export async function createTradePayment(data: FormData) {
  await run(data, "create_trade_payment", {
    p_customer_id: uuid(data, "customer_id"), p_kind: text(data, "kind"), p_period_start: day(data, "period_start"), p_period_end: day(data, "period_end"),
    p_amount: amount(data, "amount"), p_currency_id: uuid(data, "currency_id"), p_amount_includes_vat: data.get("amount_includes_vat") === "on",
    p_commercial_program_id: uuid(data, "commercial_program_id", false), p_document_number: text(data, "document_number") || null,
    p_document_date: day(data, "document_date"), p_note: text(data, "note") || null,
  }, "Выплата сохранена черновиком: её утверждает Директор или Исполнительный директор", "Не удалось сохранить выплату.");
}
export async function approveTradePayment(data: FormData) {
  await run(data, "approve_trade_payment", { p_payment_id: uuid(data, "payment_id") }, "Выплата утверждена", "Не удалось утвердить выплату.");
}
export async function markTradePaymentPaid(data: FormData) {
  await run(data, "mark_trade_payment_paid", {
    p_payment_id: uuid(data, "payment_id"), p_paid_on: day(data, "paid_on"), p_payment_reference: text(data, "payment_reference") || null,
  }, "Оплата отмечена", "Не удалось отметить оплату.");
}
export async function cancelTradePayment(data: FormData) {
  await run(data, "cancel_trade_payment", { p_payment_id: uuid(data, "payment_id"), p_reason: text(data, "reason") }, "Выплата отменена", "Не удалось отменить выплату.");
}

export async function createPromoClaim(data: FormData) {
  await run(data, "create_promo_claim", {
    p_program_id: uuid(data, "program_id"), p_customer_id: uuid(data, "customer_id"), p_document_number: text(data, "document_number") || null,
    p_document_date: day(data, "document_date"), p_note: text(data, "note") || null,
  }, "Расшифровка создана: добавьте строки", "Не удалось создать расшифровку.");
}
export async function setPromoClaimLine(data: FormData) {
  await run(data, "set_promo_claim_line", {
    p_claim_id: uuid(data, "claim_id"), p_product_id: uuid(data, "product_id"), p_quantity_pieces: amount(data, "quantity_pieces"),
    p_claimed_amount: amount(data, "claimed_amount"),
  }, "Строка расшифровки сохранена", "Не удалось сохранить строку.");
}
export async function removePromoClaimLine(data: FormData) {
  await run(data, "remove_promo_claim_line", { p_line_id: uuid(data, "line_id") }, "Строка удалена", "Не удалось удалить строку.");
}
export async function approvePromoClaim(data: FormData) {
  await run(data, "approve_promo_claim", { p_claim_id: uuid(data, "claim_id") },
    "Расшифровка утверждена: акционный бонус ждёт оплаты на вкладке «Выплаты сетям»", "Не удалось утвердить расшифровку.");
}
export async function cancelPromoClaim(data: FormData) {
  await run(data, "cancel_promo_claim", { p_claim_id: uuid(data, "claim_id"), p_reason: text(data, "reason") }, "Расшифровка отменена", "Не удалось отменить расшифровку.");
}
