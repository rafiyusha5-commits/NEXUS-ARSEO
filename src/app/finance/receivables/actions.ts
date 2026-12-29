"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth/access";
import { ruleViolationMessage } from "@/lib/errors/public-message";
import { bankAnswer } from "@/lib/finance/bank-list";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const value = (formData: FormData, key: string) => { const raw = formData.get(key); return typeof raw === "string" ? raw.trim() : ""; };
const go = (path: string, kind: "error" | "success", message: string): never =>
  redirect(`${path}${path.includes("?") ? "&" : "?"}${kind}=${encodeURIComponent(message)}`);
const amount = (raw: string) => { const parsed = Number(raw.replace(/\s/g, "").replace(",", ".")); return raw && Number.isFinite(parsed) ? parsed : null; };
function refresh(customerId?: string) {
  revalidatePath("/finance/receivables"); revalidatePath("/finance/bank");
  if (customerId) revalidatePath(`/finance/receivables/${customerId}`);
}

// The answer opens the next payment of the list; a refusal leaves the same one open (docs/bank-screen.md).
export async function resolveBankLineAction(formData: FormData) {
  const answer = (kind: "error" | "success", message: string, stay = false): never => redirect(bankAnswer(formData, kind, message, stay));
  const lineId = value(formData, "line_id");
  const action = value(formData, "action");
  const customerId = value(formData, "customer_id");
  if (!UUID.test(lineId) || !["match", "ignore", "reset"].includes(action) || (customerId && !UUID.test(customerId))) answer("error", "Некорректные данные");
  if (action === "match" && !customerId) answer("error", "Выберите покупателя");
  const { supabase } = await requireUser();
  const { error } = await supabase.rpc("resolve_bank_line", {
    p_line_id: lineId, p_action: action, p_customer_id: action === "match" ? customerId : null, p_sale_id: null, p_note: value(formData, "note") || null,
  });
  if (error) answer("error", ruleViolationMessage(error, "Не удалось разнести платёж."));
  refresh(customerId || undefined);
  answer("success", action === "match" ? "Платёж разнесён" : action === "ignore" ? "Платёж отмечен как не относящийся к покупателям" : "Платёж снова ждёт решения", action === "reset");
}

export async function setCreditTermsAction(formData: FormData) {
  const customerId = value(formData, "customer_id");
  if (!UUID.test(customerId)) go("/finance/receivables", "error", "Некорректный покупатель");
  const path = `/finance/receivables/${customerId}`;
  const limitRaw = value(formData, "credit_limit"), daysRaw = value(formData, "default_deferral_days");
  const limit = limitRaw ? amount(limitRaw) : null;
  const days = daysRaw ? Number(daysRaw) : null;
  if ((limitRaw && limit === null) || (daysRaw && !Number.isInteger(days))) go(path, "error", "Проверьте лимит и отсрочку");
  const { supabase } = await requireUser();
  const { error } = await supabase.rpc("set_customer_credit_terms", {
    p_customer_id: customerId, p_credit_limit: limit, p_limit_currency: limit === null ? null : value(formData, "limit_currency") || null, p_default_deferral_days: days,
  });
  if (error) go(path, "error", ruleViolationMessage(error, "Не удалось сохранить условия."));
  refresh(customerId);
  go(path, "success", "Условия оплаты сохранены");
}

export async function addAdjustmentAction(formData: FormData) {
  const customerId = value(formData, "customer_id");
  if (!UUID.test(customerId)) go("/finance/receivables", "error", "Некорректный покупатель");
  const path = `/finance/receivables/${customerId}`;
  const sum = amount(value(formData, "amount"));
  const date = value(formData, "entry_date");
  if (sum === null || !DATE.test(date)) go(path, "error", "Укажите сумму и дату корректировки");
  const signed = value(formData, "direction") === "decrease" ? -Math.abs(sum!) : Math.abs(sum!);
  const { supabase } = await requireUser();
  const { error } = await supabase.rpc("add_customer_balance_adjustment", {
    p_customer_id: customerId, p_currency: value(formData, "currency") || "KZT", p_entry_date: date, p_amount: signed, p_reason: value(formData, "reason"),
  });
  if (error) go(path, "error", ruleViolationMessage(error, "Не удалось записать корректировку."));
  refresh(customerId);
  go(path, "success", "Корректировка записана");
}

export async function recordActAction(formData: FormData) {
  const customerId = value(formData, "customer_id");
  if (!UUID.test(customerId)) go("/finance/receivables", "error", "Некорректный покупатель");
  const path = `/finance/receivables/${customerId}`;
  const balance = amount(value(formData, "act_balance"));
  const date = value(formData, "as_of");
  if (balance === null || !DATE.test(date)) go(path, "error", "Укажите дату и сальдо по акту");
  const { supabase } = await requireUser();
  const { data, error } = await supabase.rpc("record_reconciliation_act", {
    p_customer_id: customerId, p_currency: value(formData, "currency") || "KZT", p_as_of: date,
    p_act_balance: value(formData, "side") === "advance" ? -Math.abs(balance!) : balance, p_note: value(formData, "note") || null,
  });
  if (error) go(path, "error", ruleViolationMessage(error, "Не удалось записать акт сверки."));
  const difference = Number((data as { difference?: number } | null)?.difference ?? 0);
  refresh(customerId);
  go(path, difference === 0 ? "success" : "error", difference === 0 ? "Акт сверки совпадает с данными Nexus"
    : `Акт записан. Расхождение с Nexus: ${difference.toLocaleString("ru-RU", { minimumFractionDigits: 2 })}. Найдите причину в журнале ниже.`);
}

export async function recordCreditDecisionAction(formData: FormData) {
  const saleId = value(formData, "sale_id");
  if (!UUID.test(saleId)) redirect("/sales?error=Некорректный заказ");
  const path = `/sales/${saleId}?tab=payment`;
  const { supabase } = await requireUser();
  const { error } = await supabase.rpc("record_sale_credit_decision", { p_sale_id: saleId, p_reason: value(formData, "reason") });
  if (error) go(path, "error", ruleViolationMessage(error, "Не удалось записать решение."));
  revalidatePath(`/sales/${saleId}`);
  go(path, "success", "Решение записано, бухгалтерия уведомлена. Теперь заказ можно подтвердить.");
}
