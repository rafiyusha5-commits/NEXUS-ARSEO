"use client";

import Link from "next/link";
import { useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { DOCUMENT_FILE_ACCEPT, MAX_DOCUMENT_FILE_SIZE_BYTES, MAX_DOCUMENT_FILE_SIZE_LABEL } from "@/lib/documents/files";
import { describeExtractionSummary } from "@/lib/document-extraction/summary";
import type { LinkOptionGroup } from "@/lib/documents/link-objects";
import { inferDocumentTypeId, titleFromFileName, type BulkDocumentType } from "@/lib/documents/bulk";

type UploadType = BulkDocumentType & { category: string };
type UploadRow = {
  key: string;
  file: File;
  checked: boolean;
  documentTypeId: string;
  title: string;
  state: "ready" | "uploading" | "done" | "error";
  message: string;
};

const rowKey = (file: File) => `${file.name}:${file.size}:${file.lastModified}`;

/** `initialTypeId`, `initialTransportId` — the missing document this was opened for: its files are of that type and vehicle. */
export function BulkDocumentUpload({ types, primaryLink, autoExtractShipmentId, transports, initialTypeId, initialTransportId, objects, canExtract }: { types: UploadType[]; primaryLink?: string; autoExtractShipmentId?: string; transports?: Array<{ id: string; label: string }>; initialTypeId?: string; initialTransportId?: string;
  /** Without a fixed object — «К чему относится» to choose from; a shipment chosen there is read at once. */ objects?: LinkOptionGroup[]; canExtract?: boolean }) {
  // A vehicle chosen here is the explicit link of every file of the batch; without it the files belong to the whole shipment.
  const [transportId, setTransportId] = useState(initialTransportId ?? "");
  const [objectValue, setObjectValue] = useState(primaryLink ?? "");
  const chosenShipment = objects && objectValue.startsWith("shipment:") ? objectValue.slice("shipment:".length) : undefined;
  const extractShipmentId = autoExtractShipmentId ?? (canExtract ? chosenShipment : undefined);
  const router = useRouter();
  const inputRef = useRef<HTMLInputElement>(null);
  const [rows, setRows] = useState<UploadRow[]>([]);
  const [running, setRunning] = useState(false);
  const [batchMessage, setBatchMessage] = useState("");
  const selected = rows.filter(row => row.checked && row.state !== "done");
  const allChecked = rows.length > 0 && rows.every(row => row.checked || row.state === "done");
  const typeOptions = useMemo(() => types.map(({ id, code, name }) => ({ id, code, name })), [types]);

  function addFiles(files: FileList | null) {
    if (!files) return;
    // FileList is live. The state updater may run after the input is reset.
    const selectedFiles = Array.from(files);
    setRows(current => {
      const known = new Set(current.map(row => row.key));
      return [...current, ...selectedFiles.filter(file => !known.has(rowKey(file))).map(file => ({
        key: rowKey(file), file, checked: file.size > 0 && file.size <= MAX_DOCUMENT_FILE_SIZE_BYTES,
        documentTypeId: initialTypeId ?? inferDocumentTypeId(file.name, typeOptions), title: titleFromFileName(file.name),
        state: "ready" as const,
        message: file.size > MAX_DOCUMENT_FILE_SIZE_BYTES ? `Файл больше ${MAX_DOCUMENT_FILE_SIZE_LABEL}` : file.size === 0 ? "Файл пустой" : "Готов к загрузке",
      }))];
    });
    if (inputRef.current) inputRef.current.value = "";
  }

  function update(key: string, patch: Partial<UploadRow>) {
    setRows(current => current.map(row => row.key === key ? { ...row, ...patch } : row));
  }

  async function uploadSelected() {
    const queue = rows.filter(row => row.checked && row.state !== "done");
    const invalid = queue.find(row => !row.documentTypeId || !row.title.trim());
    if (invalid) {
      update(invalid.key, { state: "error", message: !invalid.documentTypeId ? "Выберите тип документа" : "Укажите название" });
      return;
    }
    setRunning(true);
    setBatchMessage("");
    let completed = 0;
    for (const row of queue) {
      update(row.key, { state: "uploading", message: "Загружается…" });
      const body = new FormData();
      body.set("file", row.file); body.set("document_type_id", row.documentTypeId); body.set("title", row.title.trim());
      const link = transportId ? `shipment_transport:${transportId}` : objects ? objectValue : primaryLink;
      if (link) body.set("link_primary", link);
      try {
        const response = await fetch("/api/documents/upload", { method: "POST", body });
        const result = await response.json() as { ok?: boolean; error?: string };
        if (!response.ok || !result.ok) throw new Error(result.error || "Документ не загружен");
        completed++;
        update(row.key, { state: "done", checked: false, message: "Загружен" });
      } catch (error) {
        update(row.key, { state: "error", message: error instanceof Error ? error.message : "Ошибка загрузки" });
      }
    }
    if (completed && extractShipmentId) {
      setBatchMessage("Документы загружены. Система распознаёт комплект и сверяет данные…");
      try {
        const response = await fetch(`/api/shipments/${extractShipmentId}/sources/extract`, { method: "POST" });
        const result = await response.json() as { ok?: boolean; error?: string; summary?: { ready: number; review: number; failed: number; processing?: number; deferred?: number; reused?: number } };
        if (!response.ok || !result.ok || !result.summary) throw new Error(result.error || "Не удалось распознать комплект");
        setBatchMessage(describeExtractionSummary(result.summary));
      } catch (error) {
        setBatchMessage(`Файлы сохранены, но автоматическое распознавание не завершено: ${error instanceof Error ? error.message : "ошибка"}. Можно повторить его кнопкой ниже.`);
      }
    }
    setRunning(false);
    if (completed) router.refresh();
  }

  return <div className="bulk-upload">
    {objects && <label className="bulk-transport-choice">К чему относится<select value={objectValue} disabled={running} onChange={event => setObjectValue(event.target.value)}><option value="">Укажу позже</option>
      {objects.map(group => <optgroup label={group.label} key={group.entityType}>{group.options.map(option => <option value={option.value} key={option.value}>{option.label}</option>)}</optgroup>)}</select></label>}
    <div className="bulk-upload-toolbar">
      <label className={`${rows.length ? "ghost" : "primary"} file-button`}>{rows.length ? "+ Ещё файлы" : "+ Выбрать файлы"}<input ref={inputRef} type="file" multiple accept={DOCUMENT_FILE_ACCEPT} onChange={event => addFiles(event.target.files)} /></label>
      {rows.length > 0 && <><label className="check-label"><input type="checkbox" checked={allChecked} onChange={event => setRows(current => current.map(row => row.state === "done" ? row : { ...row, checked: event.target.checked }))} /> Выбрать все</label><button className="primary" type="button" disabled={running || !selected.length} onClick={uploadSelected}>Загрузить отмеченные ({selected.length})</button></>}
    </div>
    {!!transports?.length && <label className="bulk-transport-choice">Документы относятся к<select value={transportId} disabled={running} onChange={event => setTransportId(event.target.value)}><option value="">Ко всей поставке (общие документы: инвойс, договор)</option>{transports.map(transport => <option key={transport.id} value={transport.id}>Автомобиль {transport.label}</option>)}</select></label>}
    <p className="form-help">Каждый отмеченный файл загружается отдельно, поэтому ошибка одного документа не отменяет остальные. Максимальный размер одного файла — {MAX_DOCUMENT_FILE_SIZE_LABEL}.</p>
    {batchMessage && <div className="setup-notice">{batchMessage}</div>}
    {chosenShipment && !running && rows.some(row => row.state === "done") && <p><Link className="ghost button-link compact" prefetch={false} href={`/shipments/${chosenShipment}?tab=documents`}>Открыть документы поставки</Link></p>}
    {rows.length > 0 && <div className="table-wrap"><table className="data-table bulk-upload-table"><thead><tr><th></th><th>Файл</th><th>Тип документа</th><th>Название</th><th>Состояние</th></tr></thead><tbody>{rows.map(row => <tr key={row.key} className={row.state === "error" ? "has-error" : ""}>
      <td><input aria-label={`Загрузить ${row.file.name}`} type="checkbox" checked={row.checked} disabled={running || row.state === "done"} onChange={event => update(row.key, { checked: event.target.checked, state: row.state === "error" ? "ready" : row.state })} /></td>
      <td><strong>{row.file.name}</strong><small>{(row.file.size / 1024).toLocaleString("ru-RU", { maximumFractionDigits: 1 })} КБ</small></td>
      <td><select aria-label={`Тип для ${row.file.name}`} value={row.documentTypeId} disabled={running || row.state === "done"} onChange={event => update(row.key, { documentTypeId: event.target.value, state: "ready", message: "Готов к загрузке" })}><option value="">Выберите тип</option>{types.map(type => <option key={type.id} value={type.id}>{type.name}</option>)}</select></td>
      <td><input aria-label={`Название для ${row.file.name}`} value={row.title} disabled={running || row.state === "done"} maxLength={300} onChange={event => update(row.key, { title: event.target.value })} /></td>
      <td><span className={`doc-badge bulk-${row.state}`}>{row.message}</span>{row.state !== "uploading" && row.state !== "done" && <button className="text-button" type="button" onClick={() => setRows(current => current.filter(item => item.key !== row.key))}>Убрать</button>}</td>
    </tr>)}</tbody></table></div>}
  </div>;
}
