"use server";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/auth/access";
import { PublicError, ruleViolationMessage } from "@/lib/errors/public-message";

// The date from which all the shipped sales are in Nexus (202612110100): the window of the average starts no earlier.
// The database checks the right («Планы закупок: создание»), the date and the reason, and keeps every decision.
const field = (data: FormData, key: string) => String(data.get(key) ?? "").trim();
// Back to the page the form was sent from: only an address of this section.
function backTo(data: FormData) {
  const back = field(data, "back");
  return /^\/replenishment\/(stock(\/[0-9a-f-]{36})?|order)(\?[^#]*)?$/i.test(back) ? back : "/replenishment/stock";
}
function withMessage(address: string, key: "error" | "success", message: string) {
  const [path, query = ""] = address.split("?");
  const params = new URLSearchParams(query);
  params.delete("error"); params.delete("success"); params.set(key, message);
  return `${path}?${params}`;
}

export async function setSalesHistoryStart(data: FormData) {
  const back = backTo(data);
  try {
    const { supabase } = await requireUser();
    const date = field(data, "complete_from");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new PublicError("Укажите дату");
    const { error } = await supabase.rpc("set_sales_history_start", { p_complete_from: date, p_reason: field(data, "reason") });
    if (error) throw error;
  } catch (error) {
    redirect(withMessage(back, "error", ruleViolationMessage(error)));
  }
  revalidatePath("/replenishment/stock");
  redirect(withMessage(back, "success", "Дата полной истории продаж сохранена"));
}
