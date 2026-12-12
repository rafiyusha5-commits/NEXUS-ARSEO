"use server";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/auth/access";
import { PublicError, ruleViolationMessage } from "@/lib/errors/public-message";

// Settings of a supplier's order (202612110200). The database checks the right («Планы закупок: создание»), every value
// and that the per-product multiples belong to the supplier, and keeps every decision with its reason.
const field = (data: FormData, key: string) => String(data.get(key) ?? "").trim();
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function number(data: FormData, key: string) {
  const raw = field(data, key).replace(",", "."), value = Number(raw);
  if (!raw || !Number.isFinite(value)) throw new PublicError("Проверьте числовые поля");
  return value;
}
function backTo(supplier: string, key: "error" | "success", message: string) {
  return `/replenishment/order?${new URLSearchParams({ supplier, [key]: message })}`;
}

export async function saveSupplierOrderSettings(data: FormData) {
  const supplier = field(data, "supplier");
  if (!UUID.test(supplier)) redirect("/replenishment/order");
  try {
    const { supabase } = await requireUser();
    const units: Record<string, string> = {};
    for (const [key, value] of data.entries()) {
      const match = /^unit:(.+)$/.exec(key);
      if (match && UUID.test(match[1]) && (value === "box" || value === "pallet")) units[match[1]] = value;
    }
    const settings = {
      productionDays: number(data, "productionDays"), transitDays: number(data, "transitDays"), distributionDays: number(data, "distributionDays"),
      coverDays: number(data, "coverDays"), serviceZ: number(data, "serviceZ"), minShelfPct: number(data, "minShelfPct"),
      defaultUnit: field(data, "defaultUnit"), units,
    };
    const { error } = await supabase.rpc("set_supplier_order_settings", { p_supplier_id: supplier, p_settings: settings, p_reason: field(data, "reason") });
    if (error) throw error;
  } catch (error) {
    redirect(backTo(supplier, "error", ruleViolationMessage(error)));
  }
  revalidatePath("/replenishment/order");
  redirect(backTo(supplier, "success", "Настройки поставщика сохранены"));
}

export type PlanState = { error?: string };
// «В план закупок» (202612110300): the order becomes a draft purchase plan, without a forecast; the database checks
// the rights, the products, the boxes and pallets, an unfinished plan with the same goods and a repeated request.
// An error stays on the page with the employee's quantities; the plan opens once it is created.
export async function createPlanFromOrder(_state: PlanState, data: FormData): Promise<PlanState> {
  let plan: string;
  try {
    const { supabase } = await requireUser();
    const request = field(data, "request"), supplier = field(data, "supplier");
    if (!UUID.test(request) || !UUID.test(supplier)) throw new PublicError("Обновите страницу заказа и повторите");
    let lines: unknown;
    try { lines = JSON.parse(field(data, "lines")); } catch { throw new PublicError("Обновите страницу заказа и повторите"); }
    const { data: id, error } = await supabase.rpc("create_purchase_plan_from_order", {
      p_request_id: request, p_supplier_id: supplier, p_name: field(data, "name"), p_horizon_days: number(data, "horizon"),
      p_lines: lines, p_reason: field(data, "reason"),
    });
    if (error) throw error;
    plan = String(id);
  } catch (error) {
    return { error: ruleViolationMessage(error) };
  }
  revalidatePath("/purchase-plans");
  redirect(`/purchase-plans?${new URLSearchParams({ plan, success: "План закупок создан из заказа: проверьте его и отправьте на логистическую проверку" })}`);
}
