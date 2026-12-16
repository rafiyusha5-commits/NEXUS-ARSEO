"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth/access";
import { ruleViolationMessage } from "@/lib/errors/public-message";
import { parseInvoiceGoodsForm } from "@/lib/shipments/invoice-goods-form";

// «Из инвойса» on the «Товары» tab (owner decision 16.12.2026): the confirmed invoice lines become the shipment's goods.
// The form carries what the page showed; the database checks every value again (apply_invoice_goods, 202612160500).

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const value = (form: FormData, key: string) => { const raw = form.get(key); return typeof raw === "string" ? raw.trim() : ""; };
const back = (id: string, kind: "error" | "success", message: string) => `/shipments/${id}?tab=items&${kind}=${encodeURIComponent(message)}#invoice-goods`;

/** «Подтвердить» on one line, or «Подтвердить всё» (apply="*"): one transaction either way. */
export async function applyInvoiceGoodsAction(form: FormData) {
  const id = value(form, "shipment_id");
  if (!UUID.test(id)) redirect("/shipments");
  const parsed = parseInvoiceGoodsForm(form);
  if ("error" in parsed) redirect(back(id, "error", parsed.error));
  const { supabase } = await requireUser();
  const { data, error } = await supabase.rpc("apply_invoice_goods", { p_shipment_id: id, p_changes: parsed.changes });
  if (error || !data) redirect(back(id, "error", ruleViolationMessage(error, "Не удалось записать товары из инвойса")));
  const result = data as { added: number; updated: number; removed: number };
  revalidatePath(`/shipments/${id}`);
  const parts = [result.added && `добавлено: ${result.added}`, result.updated && `изменено: ${result.updated}`, result.removed && `удалено: ${result.removed}`].filter(Boolean);
  redirect(back(id, "success", `Товары из инвойса записаны${parts.length ? ` (${parts.join(", ")})` : ""}.`));
}

/** «Сопоставить»: the product chosen for an invoice line the catalog did not find. */
export async function matchInvoiceLineAction(form: FormData) {
  const id = value(form, "shipment_id");
  if (!UUID.test(id)) redirect("/shipments");
  const extractionId = value(form, "extraction_id");
  const number = value(form, "line_number");
  const product = value(form, "product_id");
  if (!UUID.test(extractionId) || !/^\d{1,5}$/.test(number)) redirect(back(id, "error", "Обновите страницу и повторите"));
  if (!product) redirect(back(id, "error", "Выберите товар для строки инвойса"));
  if (!UUID.test(product)) redirect(back(id, "error", "Выберите товар из списка"));
  const { supabase } = await requireUser();
  const { data, error } = await supabase.rpc("match_invoice_line", {
    p_extraction_id: extractionId, p_line_number: Number(number), p_line_key: value(form, "line_key").slice(0, 400),
    p_product_id: product, p_supplier_sku: value(form, "supplier_sku").slice(0, 100) || null,
  });
  if (error || !data) redirect(back(id, "error", ruleViolationMessage(error, "Не удалось сопоставить строку инвойса")));
  revalidatePath(`/shipments/${id}`);
  const remembered = (data as { remembered?: boolean }).remembered;
  redirect(back(id, "success", `Строка инвойса сопоставлена${remembered ? ": артикул завода запомнен в карточке товара, в следующий раз он найдётся сам" : ""}. Теперь подтвердите её.`));
}
