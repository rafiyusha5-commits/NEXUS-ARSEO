import { checkDocumentFile, MAX_DRIVE_DOCUMENT_FILE_SIZE_BYTES, MAX_DRIVE_DOCUMENT_FILE_SIZE_LABEL } from "../documents/files.ts";
import { isOrderWorkbook } from "../shipments/order-workbook.ts";

export type Candidate = {
  id: string; title: string; type: string; versionId: string; version: number;
  status: string; review?: string; basis: "checksum" | "name" | "linked";
};
export type ReconciliationSource = {
  file_id: string; name: string; path: string; revision: string; present: boolean;
  mime_type?: string; size?: number | string | null; imported_document_id: string | null; imported_revision: string | null;
  checked_revision?: string | null; checked_checksum?: string | null;
  verified_version_ids?: string[];
};
export type VisibleDocument = Omit<Candidate, "basis"> & { checksum: string | null; filename: string | null };
export const reconciliationLabels = {
  linked: "Уже связан с документом Nexus",
  exact: "Точное совпадение содержимого",
  possible: "Возможное совпадение — нужна проверка",
  new: "Новый файл — связь не выбрана",
  changed: "Изменён на Drive после загрузки",
  removed: "Удалён из Nexus",
  missing: "Отсутствует при последней полной проверке",
  unsupported: "Формат пока не поддерживается",
  too_large: `Больше ${MAX_DRIVE_DOCUMENT_FILE_SIZE_LABEL}: уменьшите файл, Nexus такой не загрузит`,
  workbook: "Таблица «Вн расчеты»: читается в «Сверке с Вн расчетами», не загружается",
} as const;
export type ReconciliationState = keyof typeof reconciliationLabels;
export function supportedSource(source: ReconciliationSource) {
  return ["application/vnd.google-apps.document", "application/vnd.google-apps.spreadsheet", "application/vnd.google-apps.presentation"].includes(source.mime_type ?? "")
    || checkDocumentFile({ name: source.name, size: 1, type: "" }).ok;
}
/** Drive reports the size of a file; a larger file is refused by the download and the document limits. */
export function tooLarge(source: Pick<ReconciliationSource, "size">) {
  return Number(source.size ?? 0) > MAX_DRIVE_DOCUMENT_FILE_SIZE_BYTES;
}
/** Input documents MUST already be restricted by session RLS, the deleted ones too. Never send hashes to the client. */
export function reconcileSource(source: ReconciliationSource, documents: VisibleDocument[], activeLinkedIds: Set<string>, deletedIds: ReadonlySet<string> = new Set()) {
  const { checked_checksum, checked_revision, verified_version_ids, imported_document_id, imported_revision, ...safe } = source;
  const linked = documents.find(d => d.id === imported_document_id && activeLinkedIds.has(d.id));
  // «Удалить» in Nexus leaves the file on Drive: it must not come back as a new one with the next «Загрузить папку».
  const removed = imported_document_id !== null && deletedIds.has(imported_document_id) ? imported_document_id : null;
  const verified = checked_revision === source.revision && Boolean(checked_checksum);
  const candidates: Candidate[] = documents.flatMap(d => {
    const basis = linked?.id === d.id ? "linked" : verified && d.checksum === checked_checksum && verified_version_ids?.includes(d.versionId) ? "checksum"
      : [d.title, d.filename].some(n => n?.trim().toLocaleLowerCase("ru") === source.name.trim().toLocaleLowerCase("ru")) ? "name" : null;
    if (!basis) return [];
    return [{ id: d.id, title: d.title, type: d.type, versionId: d.versionId, version: d.version, status: d.status, review: d.review, basis }];
  });
  const state: ReconciliationState = !source.present ? "missing"
    : linked && imported_revision !== source.revision ? "changed" : linked ? "linked" : removed ? "removed"
    // Files that cannot be uploaded say why before anyone ticks them (owner request 13.12.2026).
    : isOrderWorkbook(source.name, source.mime_type ?? "") ? "workbook"
    : !supportedSource(source) ? "unsupported" : tooLarge(source) ? "too_large" : candidates.some(c => c.basis === "checksum") ? "exact"
    : candidates.length ? "possible" : "new";
  // A receipt for a document no longer visible/linked must not disclose its identity or existence.
  return { ...safe, state, candidates, verified, imported_document_id: linked?.id ?? null, removed_document_id: removed,
    imported_revision: linked ? imported_revision : null };
}
