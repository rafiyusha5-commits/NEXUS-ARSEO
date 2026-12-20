"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth/access";
import { ruleViolationMessage } from "@/lib/errors/public-message";

// The «Расходы» tab of a shipment (owner request 20.12.2026): an expense is created confirmed, with a document of this
// shipment only (create_confirmed_expense, 202612210100); «Не расход» stops proposing a document (skip_expense_document).
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const text = (form: FormData, key: string) => { const value = form.get(key); return typeof value === "string" ? value.trim() : ""; };
const id = (form: FormData, key: string) => { const value = text(form, key); return UUID.test(value) ? value : null; };
const back = (shipmentId: string, kind: "error" | "success", message: string) =>
  `/shipments/${shipmentId}?tab=expenses&${kind}=${encodeURIComponent(message)}`;

export async function createShipmentExpenseAction(form: FormData) {
  const shipmentId = id(form, "shipment_id");
  if (!shipmentId) redirect("/shipments");
  const amount = Number(text(form, "amount").replace(/\s/gu, "").replace(",", "."));
  if (!Number.isFinite(amount) || amount <= 0) redirect(back(shipmentId, "error", "Укажите сумму расхода больше нуля"));
  if (!id(form, "currency_id")) redirect(back(shipmentId, "error", "Выберите валюту расхода"));
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(text(form, "incurred_at"))) redirect(back(shipmentId, "error", "Укажите дату расхода"));
  const { supabase } = await requireUser();
  const { error } = await supabase.rpc("create_confirmed_expense", {
    p_shipment_id: shipmentId, p_expense_type: text(form, "expense_type"), p_payee_counterparty_id: id(form, "payee_counterparty_id"),
    p_amount: amount, p_currency_id: id(form, "currency_id"), p_incurred_at: text(form, "incurred_at"),
    p_is_planned: text(form, "is_planned") === "true", p_document_id: id(form, "document_id"), p_notes: text(form, "notes") || null,
  });
  if (error) redirect(back(shipmentId, "error", ruleViolationMessage(error, "Не удалось создать расход")));
  revalidatePath(`/shipments/${shipmentId}`);
  revalidatePath("/finance");
  redirect(back(shipmentId, "success", "Расход создан и подтверждён"));
}

export async function skipExpenseDocumentAction(form: FormData) {
  const shipmentId = id(form, "shipment_id");
  if (!shipmentId) redirect("/shipments");
  const { supabase } = await requireUser();
  const { error } = await supabase.rpc("skip_expense_document", { p_document_id: id(form, "document_id"), p_expense_type: text(form, "expense_type") });
  if (error) redirect(back(shipmentId, "error", ruleViolationMessage(error, "Не удалось убрать документ из предложенных")));
  revalidatePath(`/shipments/${shipmentId}`);
  redirect(back(shipmentId, "success", "Документ больше не предлагается как расход"));
}
