"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth/access";
import { publicErrorMessage } from "@/lib/errors/public-message";
import { registerDocumentWithFile, type OperationDeps, type UploadedFile } from "@/lib/documents/operations.ts";
import { isUuid } from "@/lib/documents/rules.ts";
import { createDocumentGateway, randomHex, sha256Hex } from "@/lib/documents/supabase-gateway.ts";
import { SALE_DOCUMENT_TYPE_CODES, saleDocumentTitle } from "@/lib/sales/sale-documents";

const deps: OperationDeps = { newDocumentId: () => crypto.randomUUID(), randomHex, sha256Hex };

function text(formData: FormData, name: string) {
  const value = formData.get(name);
  return typeof value === "string" ? value.trim() : "";
}

function uploadedFile(formData: FormData): UploadedFile | null {
  const value = formData.get("file");
  if (!value || typeof value === "string" || value.size === 0) return null;
  return { name: value.name, size: value.size, type: value.type, bytes: async () => new Uint8Array(await value.arrayBuffer()) };
}

function go(path: string, kind: "error" | "success", message: string): never {
  redirect(`${path}&${kind}=${encodeURIComponent(message)}`);
}

// Attaches a file to a customer order (owner decision 09.12.2026). The document is registered like any other, with the
// order as its main object; the database checks the right to create documents and that the employee sees the order.
// A file that is already in Nexus (for example, attached to the customer earlier) is not registered twice: the existing
// document is linked to the order instead.
export async function attachSaleDocumentAction(formData: FormData) {
  const { supabase, user } = await requireUser();
  const saleId = text(formData, "sale_id");
  if (!isUuid(saleId)) redirect("/sales?error=" + encodeURIComponent("Некорректный заказ"));
  const back = `/sales/${saleId}?tab=${text(formData, "return_tab") === "related" ? "related" : "documents"}`;
  const file = uploadedFile(formData);
  if (!file) go(back, "error", "Выберите файл");
  const number = text(formData, "document_number");
  const note = text(formData, "note");
  const documentDate = text(formData, "document_date");
  if (number.length > 120) go(back, "error", "Номер не должен быть длиннее 120 символов");
  if (note.length > 1000) go(back, "error", "Примечание не должно быть длиннее 1000 символов");

  const [{ data: sale }, { data: type }] = await Promise.all([
    supabase.from("sales").select("id,sale_number").eq("id", saleId).maybeSingle(),
    supabase.from("document_types").select("id,code,name_ru").eq("id", text(formData, "document_type_id")).eq("is_active", true).maybeSingle(),
  ]);
  if (!sale) go(back, "error", "Заказ не найден или недоступен");
  if (!type || !(SALE_DOCUMENT_TYPE_CODES as readonly string[]).includes(type.code)) go(back, "error", "Выберите вид документа");

  const gateway = createDocumentGateway(supabase, user.id);
  const result = await registerDocumentWithFile(gateway, deps, {
    document_type_id: type.id,
    title: saleDocumentTitle(type.name_ru, number || null, file.name, sale.sale_number),
    document_number: number || null,
    description: note || null,
    document_date: documentDate || null,
    valid_until: null,
    language: null,
    currency_id: null,
    amount: null,
  }, [{ entity_type: "sale", entity_id: saleId, link_role: "primary" }], file);

  if (!result.ok && result.code === "duplicate") {
    const existing = await gateway.findDocumentWithChecksum(await sha256Hex(await file.bytes())).catch(() => null);
    if (!existing) go(back, "error", result.error);
    const { error } = await supabase.from("document_links").insert({ document_id: existing.id, entity_type: "sale", entity_id: saleId, link_role: "related" });
    if (error && error.code !== "23505") go(back, "error", publicErrorMessage(error, `Файл уже есть в Nexus («${existing.title}»), но прикрепить его к заказу не удалось.`));
    revalidatePath(`/sales/${saleId}`);
    go(back, "success", error ? `Этот файл уже прикреплён к заказу: «${existing.title}»` : `Файл уже был в Nexus («${existing.title}») и теперь прикреплён к заказу`);
  }
  if (!result.ok) go(back, "error", result.error);
  revalidatePath(`/sales/${saleId}`);
  revalidatePath("/documents");
  go(back, "success", "Файл прикреплён к заказу");
}
