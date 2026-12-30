// Documents as a list of things to do (owner decision 22.12.2026, docs/superpowers/specs/2026-12-22-documents-todo-list-design.md):
// one line per document, first what needs a person, the rest folded as ready. Pure functions, display only: what counts as
// a task was decided before (the kit by stage, the «Сверка» check, the state of the reading) and does not change here.
import { describeValues, type CheckFinding } from "../document-check/rules.ts";
import { formatDate } from "./labels.ts";
import type { KitJournal } from "./overview.ts";
import { isInternalTable, isOutsideReconciliation } from "./reconcile.ts";
import { documentExpiry } from "./rules.ts";

/** need — missing or wrong and has no document to open; new — files to take; check — open the document. */
export type DocumentMark = "need" | "new" | "reading" | "check" | "ok";
export type DocumentItem = {
  key: string; mark: DocumentMark; title: string; line: string; why: string[];
  action: string | null; href: string | null; search: string; documentId: string | null;
  /** The reading waits for the employee: «Всё верно» moves on to the next of these. */
  waits: boolean;
};
export type DocumentItemGroup = { name: string; items: DocumentItem[] };

/** none — nothing to read in it here (a photo, a sticker layout, an internal table) or not read yet; stale — read
 * before the file was replaced, and the new file has not been read. */
export type ReadingState = "none" | "pending" | "review" | "failed" | "confirmed" | "stale";
export function readingState(reading: { status: string; kind: string; current: boolean } | undefined, typeCode: string | null | undefined, mimeType: string | null | undefined): ReadingState {
  if (!reading || isOutsideReconciliation(typeCode) || isInternalTable({ status: reading.status, kind: reading.kind, mimeType })) return "none";
  if (!reading.current) return "stale";
  if (reading.status === "extracted" || reading.status === "needs_review") return "review";
  return reading.status === "pending" || reading.status === "failed" || reading.status === "confirmed" ? reading.status : "none";
}
export type ListedDocument = {
  id: string; typeName: string; category: string; title: string; number: string | null; date: string | null; validUntil: string | null;
  vehicles: readonly number[]; rejected: boolean; reading: ReadingState; autofilled: readonly string[];
  /** Said in the document and found by the search: the file, the Drive folder. */
  notes: readonly string[];
};

const GROUPS = ["Инвойсы и договоры", "Перевозка", "Таможня", "Качество", "Прочее"] as const;
const GROUP_OF: Record<string, (typeof GROUPS)[number]> = { commercial: GROUPS[0], contract: GROUPS[0], shipping: GROUPS[1], customs: GROUPS[2], quality: GROUPS[3] };
export const documentGroup = (category: string) => GROUP_OF[category] ?? "Прочее";

export const plural = (n: number, one: string, few: string, many: string) => {
  const a = n % 10, b = n % 100;
  return a === 1 && b !== 11 ? one : a >= 2 && a <= 4 && (b < 12 || b > 14) ? few : many;
};
export const documentsCount = (n: number) => `${n} ${plural(n, "документ", "документа", "документов")}`;
export const todoTitle = (n: number) => (n ? `Осталось ${n} ${plural(n, "дело", "дела", "дел")}` : "Всё готово");

function term(document: Pick<ListedDocument, "validUntil">, today: string) {
  const { state, daysLeft } = documentExpiry(document.validUntil, today);
  const date = formatDate(document.validUntil);
  if (state === "expired") return { state, text: `срок истёк ${date}`, why: `Срок действия истёк ${date}` };
  if (state === "expiring") return { state, text: `срок до ${date}, осталось ${daysLeft} дн.`, why: `Срок действия истекает ${date}, осталось ${daysLeft} дн.` };
  return { state, text: state === "valid" ? `срок до ${date}` : "", why: "" };
}

export function documentItem(document: ListedDocument, today: string, state: Pick<DocumentItem, "mark" | "why" | "action" | "href" | "waits">): DocumentItem {
  const vehicles = [...document.vehicles].sort((a, b) => a - b).map(number => `№${number}`).join(", ");
  const until = term(document, today); // said once: a term that is the task itself is not repeated in the line above it
  const line = [
    vehicles && `Машина ${vehicles}`, document.number && `№ ${document.number}`, document.date && `от ${formatDate(document.date)}`,
    !state.why.includes(until.why) && until.text, document.rejected && "отклонён, в комплект не входит",
    !document.number && !document.date && document.title !== document.typeName && document.title,
  ].filter(Boolean).join(" · ");
  return { key: document.id, documentId: document.id, title: document.typeName, line, ...state,
    search: [document.typeName, document.title, line, document.number, documentGroup(document.category), ...document.notes].filter(Boolean).join(" ") };
}

/** The ready documents by what they are, in a fixed order; empty groups are left out. */
function grouped(entries: { category: string; item: DocumentItem }[]): DocumentItemGroup[] {
  return GROUPS.map(name => ({ name, items: entries.filter(entry => documentGroup(entry.category) === name).map(entry => entry.item)
    .sort((a, b) => a.title.localeCompare(b.title, "ru") || a.line.localeCompare(b.line, "ru")) })).filter(group => group.items.length);
}

export type DocumentTodoList = { todo: DocumentItem[]; ready: DocumentItemGroup[]; later: string[]; documents: number; warnings: number };

export type ShipmentListInput = {
  shipmentId: string; kit: KitJournal; documents: readonly ListedDocument[]; findings: readonly CheckFinding[];
  /** Files of the bound Drive folder that are not in Nexus yet and can be loaded. */
  driveNew: number; today: string; canUpload: boolean; canImport: boolean;
};

const UNREAD: Partial<Record<ReadingState, string[]>> = {
  failed: ["Не удалось прочитать: повторите чтение или введите данные"],
  stale: ["Файл заменён, новый ещё не прочитан"],
};
const reason = (finding: CheckFinding) => [finding.message, describeValues(finding)].filter(Boolean).join(" · ");

/** The «Документы» tab of a shipment. */
export function shipmentDocumentList(input: ShipmentListInput): DocumentTodoList {
  const tab = `/shipments/${input.shipmentId}?tab=documents`;
  const known = new Set(input.documents.map(document => document.id));
  const errors = input.findings.filter(finding => finding.severity === "error");
  const lines = input.kit.groups.flatMap(group => group.lines);
  const missing = lines.filter(line => line.tone === "now");

  const need: DocumentItem[] = missing.map(line => ({
    key: `need|${line.key}`, mark: "need", title: line.name, line: "не загружен", why: [], documentId: null, waits: false, search: line.name,
    action: input.canUpload ? "Загрузить" : null,
    href: input.canUpload ? `${tab}&panel=upload&type=${line.typeId}${line.transportId ? `&vehicle=${line.transportId}` : ""}` : null,
  }));
  // The check names a missing document too: it is the same task when the kit already asks for that document.
  const asked = (finding: CheckFinding) => finding.code === "document_missing" && missing.some(line => {
    const [name, vehicle] = line.name.split(" · машина №");
    return finding.message.includes(`«${name}»`) && (!vehicle || finding.transportNo === undefined || String(finding.transportNo) === vehicle);
  });
  const orphans: DocumentItem[] = errors.filter(finding => !(finding.documentId && known.has(finding.documentId)) && !asked(finding)).map(finding => ({
    key: `error|${finding.key}`, mark: "need", title: finding.message, documentId: null, waits: false, why: [],
    line: [finding.transportNo ? `Машина №${finding.transportNo}` : "", finding.documentTitle, describeValues(finding)].filter(Boolean).join(" · ") || "замечание к поставке",
    search: [finding.message, finding.documentTitle].filter(Boolean).join(" "), action: "Открыть", href: `${tab}&panel=check`,
  }));
  const drive: DocumentItem[] = input.driveNew && input.canImport ? [{
    key: "drive", mark: "new", title: `${input.driveNew} ${plural(input.driveNew, "новый файл", "новых файла", "новых файлов")} в папке Google Drive`,
    line: "ещё не в Nexus", why: [], documentId: null, waits: false, search: "Google Drive папка новые файлы", action: "Загрузить", href: `${tab}&panel=drive`,
  }] : [];

  const reading: DocumentItem[] = [], check: { rank: number; item: DocumentItem }[] = [], ready: { category: string; item: DocumentItem }[] = [];
  for (const document of input.documents) {
    const href = `${tab}&doc=${document.id}`;
    const own = errors.filter(finding => finding.documentId === document.id).map(reason);
    const waits = document.reading === "review" || document.reading === "failed" || document.reading === "stale";
    if (document.reading === "pending") {
      reading.push(documentItem(document, input.today, { mark: "reading", why: own, action: null, href, waits: false }));
    } else if (own.length || waits) {
      const why = [...own, ...(UNREAD[document.reading] ?? [])];
      check.push({ rank: own.length ? 0 : UNREAD[document.reading] ? 1 : 2,
        item: documentItem(document, input.today, { mark: "check", why, action: "Проверить", href, waits }) });
    } else ready.push({ category: document.category, item: documentItem(document, input.today, { mark: "ok", why: [], action: null, href, waits: false }) });
  }
  check.sort((a, b) => a.rank - b.rank || a.item.title.localeCompare(b.item.title, "ru") || a.item.line.localeCompare(b.item.line, "ru"));

  return {
    todo: [...need, ...orphans, ...drive, ...reading, ...check.map(entry => entry.item)], ready: grouped(ready),
    later: lines.filter(line => line.tone === "later").map(line => line.name),
    documents: input.documents.length, warnings: input.findings.filter(finding => finding.severity === "warning").length,
  };
}

/** The document «Всё верно» opens next: the one after `current` that waits for a check, round to the first. */
export function nextToCheck(list: Pick<DocumentTodoList, "todo">, current: string): string | null {
  const waiting = list.todo.filter(item => item.waits && item.documentId);
  const at = waiting.findIndex(item => item.documentId === current);
  const next = at < 0 ? waiting[0] : waiting[(at + 1) % waiting.length];
  return next && next.documentId !== current ? next.documentId : null;
}

/** What one document asks for outside its shipment: its term, or a reading nobody has checked. */
export function documentState(document: ListedDocument, today: string): Pick<DocumentItem, "mark" | "why" | "action" | "waits"> {
  const { state, why } = term(document, today);
  const waits = document.reading === "review" || document.reading === "failed" || document.reading === "stale";
  const unread = waits ? UNREAD[document.reading] ?? ["Прочитан, но ещё не проверен"] : [];
  if (state === "expired") return { mark: "need", why: [why, ...unread], action: "Обновить", waits };
  if (state === "expiring") return { mark: "check", why: [why, ...unread], action: waits ? "Проверить" : "Открыть", waits };
  return waits ? { mark: "check", why: unread, action: "Проверить", waits } : { mark: "ok", why: [], action: null, waits };
}

/** Documents of a customer, supplier, product, warehouse, batch…: a task is a term that is over or about to be, or an
 *  unchecked reading where readings are known. */
export function objectDocumentList(documents: readonly ListedDocument[], options: { today: string; href: (id: string) => string }): DocumentTodoList {
  const todo: { until: string; item: DocumentItem }[] = [], ready: { category: string; item: DocumentItem }[] = [];
  for (const document of documents) {
    const state = documentState(document, options.today);
    const item = documentItem(document, options.today, { ...state, href: options.href(document.id) });
    if (state.mark === "ok") ready.push({ category: document.category, item });
    // First the terms, the nearest on top; then what is only unchecked.
    else todo.push({ until: term(document, options.today).why ? document.validUntil! : "9999", item });
  }
  return { todo: todo.sort((a, b) => a.until.localeCompare(b.until)).map(entry => entry.item), ready: grouped(ready), later: [], documents: documents.length, warnings: 0 };
}
