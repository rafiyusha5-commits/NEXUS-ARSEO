"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth/access";
import { DOCUMENT_BUCKET } from "@/lib/documents/files";
import { registerDocumentWithFile, type OperationDeps } from "@/lib/documents/operations.ts";
import { pdfPageCount, pdfPages } from "@/lib/documents/pdf-pages";
import { isUuid } from "@/lib/documents/rules.ts";
import { pagesText, splitParts } from "@/lib/documents/split-plan";
import { createDocumentGateway, randomHex, sha256Hex } from "@/lib/documents/supabase-gateway.ts";
import { publicErrorMessage } from "@/lib/errors/public-message";
import { loadPermissions } from "@/lib/permissions";

// «Разделить по страницам» (owner decision 09.12.2026, variant 3Б): the parts of one scan become documents of their
// own, linked to the shipment and to the trucks the scan was linked to. The original is kept and recorded as split.

const deps: OperationDeps = { newDocumentId: () => crypto.randomUUID(), randomHex, sha256Hex };
const text = (form: FormData, key: string) => String(form.get(key) ?? "").trim();
function go(path: string, kind: "error" | "success", message: string): never {
  redirect(`${path}${path.includes("?") ? "&" : "?"}${kind}=${encodeURIComponent(message)}`);
}

export async function splitShipmentDocumentAction(form: FormData) {
  const { supabase, user } = await requireUser();
  const shipmentId = text(form, "shipment_id"), documentId = text(form, "document_id"), versionId = text(form, "version_id");
  if (!isUuid(shipmentId) || !isUuid(documentId) || !isUuid(versionId)) redirect("/shipments");
  const back = `/shipments/${shipmentId}/split/${documentId}`;
  const permissions = await loadPermissions(supabase, ["source_documents.extract", "documents.create", "shipments.view", "documents.view"] as const);
  if (Object.values(permissions).some(granted => !granted)) go(back, "error", "Нет права разделять документы поставки");

  const pageCount = Number(text(form, "page_count"));
  if (!Number.isInteger(pageCount) || pageCount < 2 || pageCount > 20) go(back, "error", "Обновите страницу и повторите");
  const pages = Array.from({ length: pageCount }, (_, index) => index + 1);
  const parts = splitParts(pages.map(page => text(form, `kind:${page}`)), pages.map(page => form.get(`start:${page}`) === "yes"));
  if ("error" in parts) go(back, "error", parts.error);

  const { data: document } = await supabase.from("documents")
    .select("id,title,current_version,archived_at,versions:document_versions!document_versions_document_id_fkey(id,version_number,is_current,storage_path,mime_type,original_filename)")
    .eq("id", documentId).maybeSingle();
  const version = (document?.versions as Array<{ id: string; version_number: number; is_current: boolean; storage_path: string; mime_type: string; original_filename: string }> | undefined)
    ?.find(row => row.id === versionId && row.is_current && row.version_number === document?.current_version);
  if (!document || document.archived_at || !version) go(back, "error", "Файл изменён или недоступен. Откройте разделение заново");
  if (version.mime_type !== "application/pdf") go(back, "error", "Разделить можно только PDF");

  const { data: file } = await supabase.storage.from(DOCUMENT_BUCKET).download(version.storage_path);
  if (!file) go(back, "error", "Не удалось скачать файл. Повторите");
  const bytes = new Uint8Array(await file.arrayBuffer());
  let actualPages = 0;
  try { actualPages = await pdfPageCount(bytes); } catch { go(back, "error", "PDF не читается: разделить его нельзя"); }
  if (actualPages !== pageCount) go(back, "error", "В файле другое число страниц. Откройте разделение заново");

  // A link of a document knows only the id of its vehicle: there is no key between the two tables to join them by.
  const { data: trucks } = await supabase.from("shipment_transports").select("id").eq("shipment_id", shipmentId);
  const [{ data: transportLinks }, { data: types }] = await Promise.all([
    supabase.from("document_links").select("entity_id").eq("document_id", documentId)
      .eq("entity_type", "shipment_transport").is("removed_at", null).in("entity_id", (trucks ?? []).map(truck => truck.id as string)),
    supabase.from("document_types").select("id,code,name_ru").eq("is_active", true).in("code", [...new Set(parts.map(part => part.kind))]),
  ]);
  const gateway = createDocumentGateway(supabase, user.id);
  const stem = (version.original_filename || "скан").replace(/\.pdf$/i, "");
  const recorded: { document_id: string; first_page: number; last_page: number }[] = [];
  for (const part of parts) {
    const type = types?.find(row => row.code === part.kind);
    if (!type) go(back, "error", "Вид документа недоступен в справочнике. Обратитесь к администратору");
    const partBytes = await pdfPages(bytes, Array.from({ length: part.last - part.first + 1 }, (_, index) => part.first + index));
    const name = `${stem} — ${type.name_ru} (${pagesText(part)}).pdf`.slice(0, 200);
    const result = await registerDocumentWithFile(gateway, deps, {
      document_type_id: type.id, title: `${type.name_ru} · ${pagesText(part)} · ${document.title}`.slice(0, 300),
      document_number: null, description: `Часть файла «${version.original_filename}», ${pagesText(part)}`.slice(0, 1000),
      document_date: null, valid_until: null, language: null, currency_id: null, amount: null,
    }, [
      { entity_type: "shipment", entity_id: shipmentId, link_role: "primary" },
      ...(transportLinks ?? []).map(link => ({ entity_type: "shipment_transport" as const, entity_id: link.entity_id as string, link_role: "related" as const })),
    ], { name, size: partBytes.byteLength, type: "application/pdf", bytes: async () => partBytes });
    let partId = result.ok ? result.value : null;
    // A repeated attempt finds the part it registered before: the same pages give the same bytes (pdf-pages.ts).
    if (!result.ok && result.code === "duplicate") partId = (await gateway.findDocumentWithChecksum(await sha256Hex(partBytes)).catch(() => null))?.id ?? null;
    if (!partId) go(back, "error", `${type.name_ru} (${pagesText(part)}) не загружен: ${result.ok ? "" : result.error}. Уже загруженные части сохранены — повторите разделение`);
    // Two parts of identical pages would be one document: say so instead of a database refusal.
    if (recorded.some(row => row.document_id === partId)) go(back, "error", `${type.name_ru} (${pagesText(part)}) совпадает с другой частью файла. Отметьте эти страницы как одну часть или пропустите повтор`);
    recorded.push({ document_id: partId, first_page: part.first, last_page: part.last });
  }

  const { error } = await supabase.rpc("record_shipment_document_split", { p_shipment_id: shipmentId, p_source_document_id: documentId, p_source_version_id: versionId, p_parts: recorded });
  if (error) go(back, "error", publicErrorMessage(error, "Части загружены, но разделение не записано. Повторите — части не задвоятся"));
  revalidatePath(`/shipments/${shipmentId}`);
  revalidatePath("/documents");
  go(`/shipments/${shipmentId}?tab=documents`, "success", `Файл разделён на ${recorded.length} документа: ${parts.map(pagesText).join(", ")}. Теперь нажмите «Распознать и сверить»`);
}
