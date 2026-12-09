"use client";
import { useEffect, useRef, useState } from "react";
import { DocumentActions } from "@/components/documents/document-actions";
import type { DocumentActionIndex } from "@/lib/documents/action-index";
import { sourceState } from "@/lib/google/shipment-folder";
import { reconciliationLabels, type Candidate, type ReconciliationState } from "@/lib/google/folder-reconciliation";
import { DriveSubmit } from "./shipment-drive-submit";
import { DRIVE_BATCH_LIMIT } from "@/lib/google/document-classify";
import { isOrderWorkbook } from "@/lib/shipments/order-workbook";
export type FolderBinding = { folder_id: string; folder_name: string; checked_at: string | null };
export type FolderFile = { file_id: string; name: string; path: string; mime_type?: string; revision: string; present: boolean; imported_document_id: string | null; imported_revision: string | null; state?: ReconciliationState; candidates?: Candidate[]; verified?: boolean; operation_id?: string; first_seen_at?: string | null; suggested?: { id: string; name: string; reason: string } | null; truck?: { number: number; id: string | null } | null };
export type FolderActions = { bind: (form: FormData) => Promise<void>; scan: (form: FormData) => Promise<void>; upload: (form: FormData) => Promise<void>; uploadMany?: (form: FormData) => Promise<void>; check?: (form: FormData) => Promise<void>; link?: (form: FormData) => Promise<void> };
export function ShipmentDriveFolderView({ shipmentId, binding, files, types, transports = [], canImport, actions, operationId, initialFolder, documentActions = {} }: { documentActions?: DocumentActionIndex;  shipmentId: string; binding: FolderBinding | null; files: FolderFile[]; types: { id: string; name_ru: string }[]; transports?: { id: string; sequence_no: number }[]; canImport: boolean; actions: FolderActions; operationId?: string; initialFolder?: string }) {
  const [search, setSearch] = useState("");
  // The file list folds when there is nothing to do in it; a link to #drive-folder («Загрузить файлы») opens it.
  const listRef = useRef<HTMLDetailsElement>(null);
  useEffect(() => { if (window.location.hash === "#drive-folder" && listRef.current) listRef.current.open = true; }, []);
  const [filter, setFilter] = useState("");
  const [folder, setFolder] = useState("");
  const group = (file: FolderFile) => file.path.includes("/") ? file.path.slice(0, file.path.lastIndexOf("/")).trim() : "Корень папки";
  const groups = [...new Set(files.map(group))].sort();
  const shown = files.filter(f => (!filter || f.state === filter) && (!folder || group(f) === folder)
    && `${f.name} ${f.path}`.toLocaleLowerCase("ru").includes(search.toLocaleLowerCase("ru")));
  const uploadable = (file: FolderFile) => file.present && !file.imported_document_id && file.state !== "unsupported" && file.state !== "exact";
  const waiting = files.filter(uploadable);
  // Scans and PDFs without a type from their name are read by content (owner decision 09.12.2026), so they are ticked too.
  const readable = (file: FolderFile) => /^(application\/pdf|image\/(jpeg|png))$/.test(file.mime_type ?? "");
  const preselected = new Set(waiting.filter(file => file.suggested || readable(file)).slice(0, DRIVE_BATCH_LIMIT).map(file => file.file_id));
  const missingTrucks = [...new Set(waiting.flatMap(file => file.truck && !file.truck.id ? [file.truck.number] : []))].sort((a, b) => a - b);
  const typeOptions = <><option value="auto">Определить по содержимому</option>{types.map(type => <option key={type.id} value={type.id}>{type.name_ru}</option>)}</>;
  const truckField = (file: FolderFile, name: string) => transports.length > 0 && <label>Автомобиль<select name={name} defaultValue={file.truck?.id ?? ""}>
    <option value="">Вся поставка</option>{transports.map(item => <option key={item.id} value={item.id}>Автомобиль №{item.sequence_no}</option>)}</select>
    {file.truck?.id && <small>Предложено: по подпапке «машина {file.truck.number}»</small>}</label>;
  const seen = (file: FolderFile) => file.first_seen_at ? new Date(file.first_seen_at).toLocaleDateString("ru-RU", { timeZone: "Asia/Almaty" }) : null;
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
      content = <>
        <div className="drive-source"><p>Подключена папка <a href={`https://drive.google.com/drive/folders/${binding.folder_id}`} target="_blank" rel="noreferrer">{binding.folder_name}</a></p>
        <p>{binding.checked_at ? `Список проверен ${new Date(binding.checked_at).toLocaleString("ru-RU", { timeZone: "Asia/Almaty" })}. Файлов в сохранённом списке: ${files.length}.` : "Нажмите «Проверить папку», чтобы увидеть её файлы."}</p></div>
        {files.some(file => file.present && isOrderWorkbook(file.name, file.mime_type ?? "")) && <p><a className="primary button-link" href={`/shipments/${shipmentId}/workbook`}>Сверить поставку с «Вн расчетами»</a> Строки заказа поставщику, растаможка, стикеры и распределение из таблицы папки — с просмотром перед сохранением.</p>}
        <form action={actions.scan}><input type="hidden" name="shipment_id" value={shipmentId}/><input type="hidden" name="operation_id" value={operationId ?? ""}/><DriveSubmit pending="Проверяю папку и вложенные папки…">{binding.checked_at ? "Обновить из Drive" : "Проверить папку"}</DriveSubmit></form>
        <details className="docs-collapse" ref={listRef} open={files.some(file => file.present && !file.imported_document_id)}>
        <summary>Файлы папки: {files.length}{waiting.length ? ` · ещё не в Nexus: ${waiting.length}` : " · все в Nexus"}</summary>
        <p>Файлы проверяются по кнопке. Удалённые или изменённые исходники не удаляют и не заменяют документы Nexus. Ярлыки пропускаются.</p>
        <p className="form-help">Выберите нужные файлы ниже. Для каждого проверьте тип и назначение. Файлов без доступной связи с документом Nexus: {files.filter(f => !f.imported_document_id).length}. Полноту обязательного комплекта проверяйте в блоке «Сверка».</p>
        <div className="form-grid">
          <label>Поиск файлов<input type="search" value={search} onChange={e => setSearch(e.target.value)}/></label>
          <label>Состояние<select aria-label="Состояние" value={filter} onChange={e => setFilter(e.target.value)}><option value="">Все ({files.length})</option>{Object.entries(reconciliationLabels).map(([key, label]) => <option key={key} value={key}>{label} ({files.filter(f => f.state === key).length})</option>)}</select></label>
          <label>Подпапка<select aria-label="Подпапка" value={folder} onChange={e => setFolder(e.target.value)}><option value="">Все подпапки</option>{groups.map(path => <option key={path}>{path}</option>)}</select></label>
        </div>
        {canImport && actions.uploadMany && waiting.length > 0 && <details className="panel" open={waiting.length > 0 && !files.some(file => file.imported_document_id)}>
          <summary><strong>Загрузить несколько файлов ({waiting.length} ещё не в Nexus)</strong></summary>
          <form action={actions.uploadMany} className="compact-list">
            <input type="hidden" name="shipment_id" value={shipmentId}/>
            <p className="form-help">Тип предложен по названию файла и подпапке — проверьте его. Если название ничего не говорит, выбрано «Определить по содержимому»: Nexus прочитает первую страницу и сам поставит вид (CMR, инвойс, упаковочный лист…), а если не поймёт — «Прочий документ». Автомобиль предложен по подпапке («1 машина»). За один раз — не больше {DRIVE_BATCH_LIMIT} файлов. Каждый файл скачивается и проверяется отдельно, как при загрузке по одному.</p>
            {missingTrucks.length > 0 && <p className="fold-notice fold-notice-warning">В папке есть подпапки машин {missingTrucks.map(number => `№${number}`).join(", ")}, а в поставке {transports.length ? "таких автомобилей нет" : "автомобилей ещё нет"}. Добавьте автомобили во вкладке «Доставка», тогда файлы сразу привяжутся к своей машине.</p>}
            {waiting.map(file => <div className="form-grid" key={file.file_id}>
              <label className="check-label" style={{ minWidth: 0, overflowWrap: "anywhere" }}><input type="checkbox" name="file_id" value={file.file_id} defaultChecked={preselected.has(file.file_id)}/> {file.path}{seen(file) && <small> · в папке с {seen(file)}</small>}</label>
              <input type="hidden" name={`revision:${file.file_id}`} value={file.revision}/><input type="hidden" name={`operation:${file.file_id}`} value={file.operation_id ?? ""}/>
              <label>Тип документа<select name={`type:${file.file_id}`} defaultValue={file.suggested?.id ?? "auto"}>{typeOptions}</select>{file.suggested && <small>Предложено: {file.suggested.reason}</small>}</label>
              {truckField(file, `transport:${file.file_id}`)}
            </div>)}
            <label className="check-label"><input type="checkbox" name="confirm" value="yes" required/> Проверил(а) типы. Загрузить отмеченные файлы в Nexus для проверки</label>
            <DriveSubmit pending="Загружаю файлы по очереди…">Загрузить отмеченные</DriveSubmit>
          </form>
        </details>}
        <p role="status">Показано {shown.length} из {files.length}</p>
        {binding.checked_at && !files.length && <p className="empty-state">В сохранённом списке пока нет файлов. Откройте подключённую папку, проверьте её состав и нажмите «Проверить папку».</p>}
        {files.length > 0 && !shown.length && <div className="empty-state"><p>Под выбранные условия файлы не найдены.</p><button className="ghost" type="button" onClick={() => { setSearch(""); setFilter(""); setFolder(""); }}>Сбросить фильтры</button></div>}
        <div className="compact-list">{shown.map(file => <article className="shipment-drive-file" key={file.file_id}>
          <div style={{ minWidth: 0, overflowWrap: "anywhere" }}><strong>{file.name}</strong><small>{file.path} · версия Drive {file.revision}</small><p>{uploadable(file) && <span className="status shipment-planning">Ещё не в Nexus</span>} {file.state ? reconciliationLabels[file.state] : sourceState(file)}{uploadable(file) && seen(file) ? ` · в папке с ${seen(file)}` : ""}</p>
            {file.present && !file.imported_document_id && file.state !== "unsupported" && actions.check && <form action={actions.check}>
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
            {file.imported_document_id ? <><DocumentActions document={documentActions[file.imported_document_id]}/>{file.revision !== file.imported_revision && <p>Для замены сначала сравните оригиналы и отдельно согласуйте новую версию. Эта проверка сохраняет ручные подтверждения.</p>}</> : file.present && file.state !== "unsupported" && file.state !== "exact" && canImport && <form action={actions.upload} className="form-grid">
              <input type="hidden" name="shipment_id" value={shipmentId}/><input type="hidden" name="file_id" value={file.file_id}/><input type="hidden" name="revision" value={file.revision}/>
              <input type="hidden" name="operation_id" value={file.operation_id ?? ""}/>
              <label>Тип документа<select name="document_type_id" required defaultValue={file.suggested?.id ?? "auto"}>{typeOptions}</select>{file.suggested && <small>Предложено: {file.suggested.reason}</small>}</label>
              {truckField(file, "transport_id")}
              <label className="check-label"><input type="checkbox" name="confirm" value="yes" required/> Загрузить этот файл в Nexus для проверки или связать уже загруженный</label>
              <DriveSubmit pending="Проверяю файл и загружаю…">Загрузить для проверки</DriveSubmit>
            </form>}
          </div>
        </article>)}</div>
        </details>
      </>;
    }
  return <section className="panel admin-section shipment-drive-panel" id="drive-folder"><div className="panel-heading"><div><p className="eyebrow">Источник документов · только чтение</p><h2>Папка Google Drive</h2></div></div><p>Google Drive остаётся без изменений. Загрузка файлов не меняет товары, приёмку, расходы и подтверждённые значения.</p>{content}</section>;
}
