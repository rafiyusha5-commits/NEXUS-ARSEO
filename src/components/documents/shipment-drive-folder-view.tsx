"use client";
import { useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { DocumentActions } from "@/components/documents/document-actions";
import type { DocumentActionIndex } from "@/lib/documents/action-index";
import { sourceState } from "@/lib/google/shipment-folder";
import { reconciliationLabels, type Candidate, type ReconciliationState } from "@/lib/google/folder-reconciliation";
import { DriveSubmit } from "./shipment-drive-submit";
import { DRIVE_BATCH_LIMIT } from "@/lib/google/document-classify";
import { isOrderWorkbook } from "@/lib/shipments/order-workbook";
import { matchesSearch } from "@/lib/documents/search";
import { useDocumentSearch, setDocumentSearch } from "./document-search";
export type FolderBinding = { folder_id: string; folder_name: string; checked_at: string | null };
export type FolderFile = { file_id: string; name: string; path: string; mime_type?: string; revision: string; present: boolean; imported_document_id: string | null; imported_revision: string | null; state?: ReconciliationState; candidates?: Candidate[]; verified?: boolean; operation_id?: string; first_seen_at?: string | null; suggested?: { id: string; name: string; reason: string } | null; truck?: { number: number; id: string | null } | null };
export type FolderActions = { bind: (form: FormData) => Promise<void>; scan: (form: FormData) => Promise<void>; upload: (form: FormData) => Promise<void>; uploadMany?: (form: FormData) => Promise<void>; check?: (form: FormData) => Promise<void>; link?: (form: FormData) => Promise<void> };
// Files of the Drive folder by subfolder (owner request 13.12.2026): every subfolder folds, its files are one compact
// line each, and «Загрузить папку» sends every file of the subfolder that is not in Nexus yet. Type and vehicle are
// chosen in the line; checking content and linking an existing document stay in the line's «Подробнее».
// `ownSearch` — the search box of this list; on the shipment tab the box at the top of the tab is used instead.
export function ShipmentDriveFolderView({ shipmentId, binding, files, types, transports = [], canImport, actions, operationId, initialFolder, documentActions = {}, ownSearch = true }: { documentActions?: DocumentActionIndex;  shipmentId: string; binding: FolderBinding | null; files: FolderFile[]; types: { id: string; name_ru: string }[]; transports?: { id: string; sequence_no: number }[]; canImport: boolean; actions: FolderActions; operationId?: string; initialFolder?: string; ownSearch?: boolean }) {
  const search = useDocumentSearch();
  // The file list folds when there is nothing to do in it; a link to #drive-folder («Загрузить файлы») opens it.
  const listRef = useRef<HTMLDetailsElement>(null);
  useEffect(() => { if (window.location.hash === "#drive-folder" && listRef.current) listRef.current.open = true; }, []);
  const [filter, setFilter] = useState("");
  const batchForm = `drive-batch-${shipmentId}`;
  // Not uploadable at all: another format, larger than the Drive limit, or a «Вн расчеты» table read by the reconciliation.
  const blocked = (file: FolderFile) => file.state === "unsupported" || file.state === "too_large" || file.state === "workbook";
  const group = (file: FolderFile) => file.path.includes("/") ? file.path.slice(0, file.path.lastIndexOf("/")).trim() : "Корень папки";
  const uploadable = (file: FolderFile) => file.present && !file.imported_document_id && !blocked(file) && file.state !== "exact";
  const waiting = files.filter(uploadable);
  // Scans and PDFs without a type from their name are read by content (owner decision 09.12.2026), so they are ticked too.
  const readable = (file: FolderFile) => /^(application\/pdf|image\/(jpeg|png))$/.test(file.mime_type ?? "");
  const preselect = () => new Set(waiting.filter(file => file.suggested || readable(file)).slice(0, DRIVE_BATCH_LIMIT).map(file => file.file_id));
  const [checked, setChecked] = useState<Set<string>>(preselect);
  // The batch form sits apart from its rows (a line holds forms of its own), so its buttons show the progress themselves.
  const [sending, setSending] = useState(false);
  // A new list from the server (after an upload or «Обновить из Drive»): the marks start again from the suggestions.
  // (State adjusted while rendering, as React recommends, not in an effect.)
  const [listed, setListed] = useState(files);
  if (listed !== files) { setListed(files); setSending(false); setChecked(preselect()); }
  const batch = Boolean(canImport && actions.uploadMany);
  const shown = files.filter(f => (!filter || f.state === filter)
    && matchesSearch(`${f.name} ${f.path} ${f.suggested?.name ?? ""}`, search));
  const groups = [...new Set(files.map(group))].sort((a, b) => a.localeCompare(b, "ru"));
  const missingTrucks = [...new Set(waiting.flatMap(file => file.truck && !file.truck.id ? [file.truck.number] : []))].sort((a, b) => a - b);
  const typeOptions = <><option value="auto">Определить по содержимому</option>{types.map(type => <option key={type.id} value={type.id}>{type.name_ru}</option>)}</>;
  const truckOptions = <><option value="">Вся поставка</option>{transports.map(item => <option key={item.id} value={item.id}>Автомобиль №{item.sequence_no}</option>)}</>;
  const seen = (file: FolderFile) => file.first_seen_at ? new Date(file.first_seen_at).toLocaleDateString("ru-RU", { timeZone: "Asia/Almaty" }) : null;
  const toggle = (id: string, on: boolean) => setChecked(current => { const next = new Set(current); if (on) next.add(id); else next.delete(id); return next; });
  // «Загрузить папку»: only this subfolder's files that are not in Nexus, at most one batch; the rest stay for the next press.
  const takeFolder = (path: string) => flushSync(() => setChecked(new Set(waiting.filter(file => group(file) === path).slice(0, DRIVE_BATCH_LIMIT).map(file => file.file_id))));
  let content;
    if (!binding) {
      content = <form action={actions.bind} className="form-grid drive-binding-form">
        <input type="hidden" name="shipment_id" value={shipmentId}/>
        <input type="hidden" name="operation_id" value={operationId ?? ""}/>
        <p>Выберите папку отдельной поставки внутри «2026» или «Будущие заказы (ARSEO)».</p>
        <label>Ссылка на папку Google Drive<input name="folder" type="url" defaultValue={initialFolder ?? ""} required placeholder="https://drive.google.com/drive/folders/…" aria-describedby="drive-folder-help"/></label>
        <p id="drive-folder-help">Скопируйте адрес папки из браузера и вставьте в это поле. После привязки нажмите «Проверить папку», чтобы получить список файлов.</p>
        <DriveSubmit pending="Проверяю доступ…">Привязать папку</DriveSubmit>
      </form>;
    } else {
      const row = (file: FolderFile) => {
        const open = uploadable(file);
        const selectable = batch && open;
        const details = Boolean(file.candidates?.length || (file.present && !file.imported_document_id && !blocked(file) && actions.check) || (open && canImport) || (file.imported_document_id && file.revision !== file.imported_revision));
        return <article className="shipment-drive-file drive-file-row" key={file.file_id}>
          {selectable ? <input type="checkbox" form={batchForm} name="file_id" value={file.file_id} checked={checked.has(file.file_id)} onChange={event => toggle(file.file_id, event.target.checked)} aria-label={`Загрузить ${file.name}`}/> : <span aria-hidden="true"/>}
          <div className="drive-file-name"><strong>{file.name}</strong>
            <small>{open ? <span className="status shipment-planning">Ещё не в Nexus</span> : file.state && blocked(file) && file.present && !file.imported_document_id ? <span className="status stage-badge-not_applicable">{reconciliationLabels[file.state]}</span> : file.state ? reconciliationLabels[file.state] : sourceState(file)}{open && seen(file) ? ` · в папке с ${seen(file)}` : ""}</small></div>
          {selectable ? <>
            <input type="hidden" form={batchForm} name={`revision:${file.file_id}`} value={file.revision}/><input type="hidden" form={batchForm} name={`operation:${file.file_id}`} value={file.operation_id ?? ""}/>
            <label className="drive-file-field"><span className="sr-only">Тип документа</span><select form={batchForm} name={`type:${file.file_id}`} defaultValue={file.suggested?.id ?? "auto"} title={file.suggested ? `Предложено: ${file.suggested.reason}` : "Nexus прочитает первую страницу и поставит вид сам"}>{typeOptions}</select></label>
            {transports.length > 0 ? <label className="drive-file-field"><span className="sr-only">Автомобиль</span><select form={batchForm} name={`transport:${file.file_id}`} defaultValue={file.truck?.id ?? ""} title={file.truck?.id ? `Предложено по подпапке «машина ${file.truck.number}»` : undefined}>{truckOptions}</select></label> : <span/>}
          </> : file.imported_document_id ? <span className="drive-file-actions"><DocumentActions document={documentActions[file.imported_document_id]}/></span> : <span/>}
          {details && <details className="drive-file-more" open={Boolean(!file.imported_document_id && file.candidates?.some(candidate => candidate.basis === "checksum"))}><summary>{file.candidates?.length ? `Похожие документы в Nexus: ${file.candidates.length}` : "Подробнее"}</summary>
            <small>{file.path} · версия Drive {file.revision}</small>
            {file.present && !file.imported_document_id && !blocked(file) && actions.check && <form action={actions.check}>
              <input type="hidden" name="shipment_id" value={shipmentId}/><input type="hidden" name="file_id" value={file.file_id}/><input type="hidden" name="revision" value={file.revision}/>
              <p>{file.verified ? "Содержимое проверено для показанной версии. Перед связыванием оно проверяется повторно." : "Содержимое ещё не сравнивалось. Имя и размер не доказывают совпадение."}</p>
              <DriveSubmit pending="Скачиваю только для проверки…">Проверить содержимое</DriveSubmit>
            </form>}
            {file.candidates?.map(candidate => <aside className="panel" key={candidate.id}>
              <strong>{candidate.title}</strong><DocumentActions document={documentActions[candidate.id]} version={candidate.version}/>
              <p>{candidate.type} · версия {candidate.version} · {({ approved: "Документ одобрен сотрудником", uploaded: "Документ не подтверждён", under_review: "Документ на проверке" } as Record<string, string>)[candidate.status] ?? "Проверка требуется"}</p>
              {candidate.review && <p>{candidate.review}</p>}
              <p>Основание: {candidate.basis === "checksum" ? "Совпадает проверенное содержимое файлов" : candidate.basis === "linked" ? "Действующая связь с поставкой" : "Совпадает имя — проверьте содержимое файлов"}. Подтверждение прочитанных реквизитов проверяется отдельно в документе.</p>
              {candidate.basis === "checksum" && file.present && !file.imported_document_id && canImport && actions.link && <form action={actions.link}>
                <input type="hidden" name="shipment_id" value={shipmentId}/><input type="hidden" name="file_id" value={file.file_id}/><input type="hidden" name="revision" value={file.revision}/>
                <input type="hidden" name="document_id" value={candidate.id}/><input type="hidden" name="version_id" value={candidate.versionId}/>
                <label className="check-label"><input type="checkbox" name="confirm" value="yes" required/> Проверил назначение документа для этой поставки</label>
                <DriveSubmit pending="Повторно проверяю источник и версию…">Связать с существующим документом</DriveSubmit>
              </form>}
            </aside>)}
            {file.imported_document_id && file.revision !== file.imported_revision && <p>Для замены сначала сравните оригиналы и отдельно согласуйте новую версию. Эта проверка сохраняет ручные подтверждения.</p>}
            {open && canImport && <form action={actions.upload} className="form-grid">
              {batch && <p className="form-help">Только этот файл, отдельно от отмеченных:</p>}
              <input type="hidden" name="shipment_id" value={shipmentId}/><input type="hidden" name="file_id" value={file.file_id}/><input type="hidden" name="revision" value={file.revision}/>
              <input type="hidden" name="operation_id" value={file.operation_id ?? ""}/>
              <label>Тип документа<select name="document_type_id" required defaultValue={file.suggested?.id ?? "auto"}>{typeOptions}</select>{file.suggested && <small>Предложено: {file.suggested.reason}</small>}</label>
              {transports.length > 0 && <label>Автомобиль<select name="transport_id" defaultValue={file.truck?.id ?? ""}>{truckOptions}</select></label>}
              <label className="check-label"><input type="checkbox" name="confirm" value="yes" required/> Загрузить этот файл в Nexus для проверки или связать уже загруженный</label>
              <DriveSubmit pending="Проверяю файл и загружаю…">{batch ? "Загрузить только этот файл" : "Загрузить для проверки"}</DriveSubmit>
            </form>}
          </details>}
        </article>;
      };
      const selected = waiting.filter(file => checked.has(file.file_id)).length;
      content = <>
        <div className="drive-source"><p>Подключена папка <a href={`https://drive.google.com/drive/folders/${binding.folder_id}`} target="_blank" rel="noreferrer">{binding.folder_name}</a></p>
        <p>{binding.checked_at ? `Список проверен ${new Date(binding.checked_at).toLocaleString("ru-RU", { timeZone: "Asia/Almaty" })}. Файлов в сохранённом списке: ${files.length}.` : "Нажмите «Проверить папку», чтобы увидеть её файлы."}</p></div>
        {files.some(file => file.present && isOrderWorkbook(file.name, file.mime_type ?? "")) && <p><a className="primary button-link" href={`/shipments/${shipmentId}/workbook`}>Сверить поставку с «Вн расчетами»</a> Строки заказа поставщику, растаможка, стикеры и распределение из таблицы папки — с просмотром перед сохранением.</p>}
        <form action={actions.scan}><input type="hidden" name="shipment_id" value={shipmentId}/><input type="hidden" name="operation_id" value={operationId ?? ""}/><DriveSubmit pending="Проверяю папку и вложенные папки…">{binding.checked_at ? "Обновить из Drive" : "Проверить папку"}</DriveSubmit></form>
        <details className="docs-collapse" ref={listRef} open={files.some(file => file.present && !file.imported_document_id)}>
        <summary>Файлы папки: {files.length}{waiting.length ? ` · ещё не в Nexus: ${waiting.length}` : " · все в Nexus"}</summary>
        <p className="form-help">Файлы сгруппированы по подпапкам Drive. Тип предложен по названию файла и подпапке, автомобиль — по подпапке («1 машина»); если название ничего не говорит, Nexus прочитает первую страницу и поставит вид сам. «Загрузить папку» загружает все файлы подпапки, которых ещё нет в Nexus (за раз — до {DRIVE_BATCH_LIMIT}). Удалённые или изменённые исходники не удаляют и не заменяют документы Nexus; ярлыки пропускаются.</p>
        {missingTrucks.length > 0 && <p className="fold-notice fold-notice-warning">В папке есть подпапки машин {missingTrucks.map(number => `№${number}`).join(", ")}, а в поставке {transports.length ? "таких автомобилей нет" : "автомобилей ещё нет"}. Добавьте автомобили во вкладке «Доставка», тогда файлы сразу привяжутся к своей машине.</p>}
        <div className="form-grid drive-filters">
          {ownSearch && <label>Поиск файлов<input type="search" value={search} onChange={e => setDocumentSearch(e.target.value)} placeholder="Название или тип документа"/></label>}
          <label>Состояние<select aria-label="Состояние" value={filter} onChange={e => setFilter(e.target.value)}><option value="">Все ({files.length})</option>{Object.entries(reconciliationLabels).map(([key, label]) => <option key={key} value={key}>{label} ({files.filter(f => f.state === key).length})</option>)}</select></label>
        </div>
        <p role="status">Показано {shown.length} из {files.length}</p>
        {binding.checked_at && !files.length && <p className="empty-state">В сохранённом списке пока нет файлов. Откройте подключённую папку, проверьте её состав и нажмите «Проверить папку».</p>}
        {files.length > 0 && !shown.length && <div className="empty-state"><p>Под выбранные условия файлы не найдены.</p><button className="ghost" type="button" onClick={() => { setDocumentSearch(""); setFilter(""); }}>Сбросить фильтры</button></div>}
        {batch && <form id={batchForm} action={actions.uploadMany} onSubmit={() => setSending(true)} hidden><input type="hidden" name="shipment_id" value={shipmentId}/></form>}
        <div className="drive-folders">{groups.map(path => {
          const inFolder = shown.filter(file => group(file) === path);
          if (!inFolder.length) return null;
          const folderWaiting = waiting.filter(file => group(file) === path);
          return <details className="docs-folder drive-folder" key={path} open={Boolean(search || filter) || folderWaiting.length > 0 && groups.length <= 8}>
            <summary><span className="docs-folder-name">{path}</span><span className="docs-count">{inFolder.length}</span>
              <span className="docs-folder-summary">{folderWaiting.length ? `ещё не в Nexus: ${folderWaiting.length}` : "все в Nexus"}</span>
              {batch && folderWaiting.length > 0 && <button className="ghost compact" type="submit" form={batchForm} name="confirm" value="yes" formNoValidate disabled={sending} onClick={() => takeFolder(path)}
                title={folderWaiting.length > DRIVE_BATCH_LIMIT ? `Загрузятся первые ${DRIVE_BATCH_LIMIT}; остальные — следующим нажатием` : undefined}>Загрузить папку ({Math.min(folderWaiting.length, DRIVE_BATCH_LIMIT)})</button>}</summary>
            <div className="compact-list">{inFolder.map(row)}</div>
          </details>;
        })}</div>
        {batch && waiting.length > 0 && <div className="drive-batch-bar">
          <label className="check-label"><input type="checkbox" form={batchForm} name="confirm" value="yes" required/> Проверил(а) типы. Загрузить отмеченные файлы в Nexus для проверки</label>
          <button className="primary" type="submit" form={batchForm} disabled={sending || !selected || selected > DRIVE_BATCH_LIMIT}>{sending ? "Загружаю файлы по очереди…" : `Загрузить отмеченные (${selected})`}</button>
          {sending && <p role="status" aria-live="polite"><progress aria-label="Загружаю файлы по очереди…"/> Загружаю файлы по очереди: каждый скачивается и проверяется отдельно.</p>}
          {selected > DRIVE_BATCH_LIMIT && <small className="login-error">За один раз — не больше {DRIVE_BATCH_LIMIT} файлов</small>}
        </div>}
        </details>
      </>;
    }
  return <section className="panel admin-section shipment-drive-panel" id="drive-folder"><div className="panel-heading"><div><p className="eyebrow">Источник документов · только чтение</p><h2>Папка Google Drive</h2></div></div><p>Google Drive остаётся без изменений. Загрузка файлов не меняет товары, приёмку, расходы и подтверждённые значения.</p>{content}</section>;
}
