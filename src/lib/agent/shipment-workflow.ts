import { folderId } from "../google/shipment-folder.ts";
import { isUuid } from "../documents/rules.ts";

/** Navigation only. Never an instruction to import, review or post. */
export function preparationRequest(question: string): { href: string; folder: string | null } | null {
  if (question.length > 1000 || !/подготов|разбер|разоб|загруз|подключ|привяж|привяз|оформ|созда|импортир/iu.test(question)
    || !/поставк|папк/iu.test(question)) return null;
  if (/(?:оформ|подготов)[\p{L}]*\s+(?:при[её]м|продаж|отгруз|заказ|резерв|перемещ)/iu.test(question)) return null;
  if (!/папк|документ|drive|диск/iu.test(question) && !/созда[\p{L}]*\s+(?:новую\s+)?поставк/iu.test(question)) return null;
  const urls = question.match(/https?:\/\/[^\s<>"'\])]+/giu) ?? [];
  const folders = new Set<string>();
  for (const url of urls) { try { folders.add(folderId(url)); } catch { /* Never fetch user-supplied URLs here. */ } }
  // Multiple folders require a human selection; no first-match import.
  const folder = folders.size === 1 ? [...folders][0] : null;
  return { href: `/assistant/shipments${folder ? `?folder=${encodeURIComponent(folder)}` : ""}`, folder };
}

export function folderHint(value: unknown): string | null {
  if (typeof value !== "string") return null;
  try { return folderId(value); } catch { return null; }
}

export function workspacePath(id: string, step: "files" | "review" | "operations" = "files"): string {
  if (!isUuid(id)) throw new Error("Некорректная поставка");
  return `/assistant/shipments/${id}?step=${step}`;
}

/** A closed return destination: a form cannot supply an arbitrary redirect URL. */
/** Since 22.12.2026 the tab is a list and what is open over it is in the address: the document the form belongs to
 *  (`doc`), the check, or the list itself. `next` — «Всё верно» goes on to another document, or back to the list. */
export function documentActionReturn(form: FormData, id: string, kind: "success" | "error", message: string, source: boolean | "check" = false, next?: string): string {
  if (!isUuid(id)) return "/shipments";
  const workflow = form.get("assistant_workflow") === "1";
  // «Прочитать строки» of «Товары из инвойса» (16.12.2026) returns to the «Товары» tab; the notice is the general one there.
  const items = !workflow && source === true && form.get("return_tab") === "items";
  const base = workflow ? workspacePath(id, source ? "review" : "files") : `/shipments/${id}?tab=${items ? "items" : "documents"}`;
  const prefix = items ? "" : source === "check" ? "check_" : source ? "source_" : "";
  const anchor = items ? "invoice-goods" : source === "check" ? "document-check" : source ? "source-documents" : "drive-folder";
  const notice = `${prefix}${kind}=${encodeURIComponent(message)}`;
  if (workflow || items) return `${base}&${notice}#${anchor}`;
  const doc = next ?? form.get("doc");
  const open = typeof doc === "string" && isUuid(doc) ? `&doc=${doc}` : source === "check" ? "&panel=check" : source ? "" : "&panel=drive";
  return `${base}${open}&${notice}`;
}

export function createReturn(form: FormData, id: string): string {
  const folder = folderHint(form.get("folder"));
  return `${workspacePath(id)}${folder ? `&folder=${encodeURIComponent(folder)}` : ""}`;
}
