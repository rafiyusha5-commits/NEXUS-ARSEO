import Link from "next/link";
import { redirect } from "next/navigation";
import { AppSidebar } from "@/components/app-sidebar";
import { PendingSubmitButton } from "@/components/pending-submit-button";
import { requirePageUser } from "@/lib/auth/access";
import { isUuid } from "@/lib/documents/rules";
import { KEEP_EACH, reconcileKey, reconcilePlural as plural, reconcileSummary, type ReconcileRow } from "@/lib/documents/reconcile";
import { loadReconciliation, type Reconciliation } from "@/lib/documents/reconcile-service";
import { publicErrorMessage } from "@/lib/errors/public-message";
import { loadPermissions } from "@/lib/permissions";
import { acceptReconciliationAction } from "./actions";

// «Сверка поставки» (2026-12-04): the shipment's documents compared with each other. Only what needs a person is open:
// disagreements and values found in a single document. Everything else was accepted by Nexus and is folded below.
type Params = { error?: string; success?: string };
const statusLabel: Record<string, string> = { pending: "читается", extracted: "прочитан", needs_review: "прочитан, проверьте", confirmed: "подтверждён", failed: "не прочитан" };
const shown = (row: Pick<ReconcileRow, "type">, value: string) => {
  if (row.type === "number") { const n = Number(value); if (Number.isFinite(n)) return n.toLocaleString("ru-RU", { maximumFractionDigits: 3 }); }
  if (row.type === "date" && /^\d{4}-\d{2}-\d{2}$/.test(value)) return value.split("-").reverse().join(".");
  return value;
};

export default async function ShipmentReconcilePage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Params> }) {
  const { id } = await params; const query = await searchParams;
  if (!isUuid(id)) redirect("/shipments");
  const { profile, roles, supabase } = await requirePageUser();
  const shell = (body: React.ReactNode, eyebrow = "Поставка · Документы") => <main className="app-shell"><AppSidebar profile={profile} roles={roles} active="shipments"/><section className="workspace admin-workspace">
    <header className="topbar"><div><p className="eyebrow">{eyebrow}</p><h1>Сверка поставки</h1></div><div className="topbar-actions"><Link className="ghost button-link" href={`/shipments/${id}?tab=documents#source-documents`}>К документам поставки</Link></div></header>
    {query.error && <div className="login-error admin-message">{query.error}</div>}{query.success && <div className="login-success admin-message">{query.success}</div>}
    {body}</section></main>;
  const permissions = await loadPermissions(supabase, ["shipments.view", "documents.view", "source_documents.review", "shipments.update"] as const);
  if (!permissions["shipments.view"] || !permissions["documents.view"]) return shell(<div className="setup-notice">Нужны права на просмотр поставки и документов.</div>);
  let data: Reconciliation | null;
  try { data = await loadReconciliation(supabase, id); }
  catch (error) { return shell(<div className="setup-notice">{publicErrorMessage(error, "Не удалось загрузить документы поставки.")}</div>); }
  if (!data) return shell(<div className="setup-notice">Поставка недоступна.</div>);

  const { rows, sources, documents, vehicles, shipment } = data;
  const canReview = permissions["source_documents.review"];
  const cardWritable = permissions["shipments.update"] && !shipment.locked && !["closed", "cancelled"].includes(shipment.status);
  const summary = reconcileSummary(rows);
  const vehicleName = (transportId: string | null) => {
    if (!transportId) return "";
    const vehicle = vehicles.find(item => item.id === transportId);
    return vehicle ? ` · машина ${vehicle.sequence_no}${vehicle.vehicle_plate ? ` (${vehicle.vehicle_plate})` : ""}` : "";
  };
  const chosenByPerson = (row: ReconcileRow) => row.state === "accepted" && !row.decision?.auto;
  const conflicts = rows.filter(row => row.state === "conflict" || (chosenByPerson(row) && row.options.length > 1));
  const singles = rows.filter(row => row.state === "single");
  const accepted = rows.filter(row => row.state === "accepted" && !conflicts.includes(row));
  const agreed = rows.filter(row => row.state === "agreed");
  const columns = sources.filter(source => conflicts.some(row => row.cells.some(cell => cell.sourceId === source.id)));
  const reading = documents.filter(item => item.current && !item.internal && !item.sticker && ["pending", "failed"].includes(item.status));
  const internal = documents.filter(item => item.internal);
  const stickers = documents.filter(item => item.current && item.sticker);
  // The value is none of the readings (all were misread): the employee types it. Also changes an accepted value.
  const manual = (row: ReconcileRow, label: string, current = "") => canReview && <details className="reconcile-edit"><summary>{label}</summary>
    <form action={acceptReconciliationAction} className="reconcile-inline">{hidden("manual", row.id)}
      <input name="value" required maxLength={500} defaultValue={current} aria-label={`${row.label}: верное значение`}
        placeholder={row.type === "number" ? "например 20450" : row.type === "date" ? "ДД.ММ.ГГГГ" : "верное значение"}/>
      <PendingSubmitButton className="primary compact" pendingText="Сохраняем…">Сохранить</PendingSubmitButton></form></details>;
  const hidden = (mode: string, rowId?: string) => <><input type="hidden" name="shipment_id" value={id}/><input type="hidden" name="mode" value={mode}/>{rowId && <input type="hidden" name="row_id" value={rowId}/>}</>;

  return shell(<>
    <section className="panel admin-section reconcile-lead">
      <p>Nexus сравнил {sources.length} {plural(sources.length, "документ", "документа", "документов")} поставки между собой. Всё, что совпало хотя бы в двух документах разных типов, принимается само. От вас нужно только то, что ниже.</p>
      {!rows.length ? <p className="reconcile-state">Пока нечего сравнивать: в поставке нет прочитанных документов. Загрузите документы и нажмите «Распознать и сверить» на вкладке «Документы».</p>
        : summary.open ? <p className="reconcile-state reconcile-open">Осталось решить: {[summary.conflicts && `${summary.conflicts} не ${plural(summary.conflicts, "совпало", "совпали", "совпали")}`, summary.singles && `${summary.singles} — только в одном документе`].filter(Boolean).join(" · ")}</p>
        : agreed.length ? <p className="reconcile-state reconcile-open">Расхождений нет. Осталось принять совпавшие значения.</p>
        : <p className="reconcile-state reconcile-done">Сверка завершена — все значения приняты и записаны в документы{cardWritable ? " и в поставку" : ""}.</p>}
      {canReview && agreed.length > 0 && <form action={acceptReconciliationAction} className="reconcile-inline">{hidden("agreed")}
        <span>{agreed.length} {plural(agreed.length, "значение совпало", "значения совпали", "значений совпали")} в документах, но ещё не принято.</span>
        <PendingSubmitButton className="primary compact" pendingText="Принимаем…">Принять совпавшие</PendingSubmitButton></form>}
      {canReview && !cardWritable && <p className="form-help">{permissions["shipments.update"] ? "Поставка закрыта: карточка не меняется, принятые значения сохраняются в документах." : "Принятые значения сохраняются в документах; в карточку поставки их запишет сотрудник с правом изменять поставку."}</p>}
      {!canReview && <p className="form-help">Принимать значения может сотрудник с правом подтверждать распознанные данные.</p>}
    </section>

    {conflicts.length > 0 && <section className="panel admin-section">
      <h2>Не совпало — выберите верное</h2>
      <p className="form-help">Nexus отметил значение, которое встречается чаще. Если оно верное — просто нажмите «Принять». Если неверно прочитаны все — «Другое значение». Выбранное значение запишется во все документы этой строки. Если верны разные значения (например, у договоров поставщика и перевозчика) — «у каждого своё»: документы не меняются.</p>
      <div className="table-wrap"><table className="data-table reconcile-table"><thead><tr><th>Показатель</th>{columns.map(source => <th key={source.id}>{source.title}</th>)}<th/></tr></thead>
        <tbody>{conflicts.map(row => {
          const formId = `reconcile-${row.id}`;
          // Contracts may rightly differ (supplier and carrier): «у каждого своё» is preselected there.
          const keep = row.state === "accepted" ? Boolean(row.decision?.keepEach) : row.keepDefault;
          const checkedKey = keep ? null : row.state === "accepted" && row.decision ? reconcileKey(row.field, row.decision.value) : row.suggestion !== null ? reconcileKey(row.field, row.suggestion) : null;
          return <tr key={row.id} className={row.state === "accepted" ? "reconcile-done-row" : undefined}>
            <td><strong>{row.label}</strong>{vehicleName(row.transportId)}{row.reopened && <small>Появилось новое значение — решите заново</small>}</td>
            {columns.map(source => {
              const cell = row.cells.find(item => item.sourceId === source.id);
              if (!cell) return <td key={source.id} className="muted-cell">нет</td>;
              const option = row.options.find(item => item.key === cell.key)!;
              return <td key={source.id}>{canReview ? <label className="reconcile-pick"><input type="radio" form={formId} name="value" value={option.value} defaultChecked={cell.key === checkedKey}/>{shown(row, cell.value)}</label> : shown(row, cell.value)}
                {cell.read && <small>прочитано: {shown(row, cell.read)}</small>}</td>;
            })}
            <td>{row.state === "accepted" && <span className="doc-badge doc-status-approved">{row.decision!.keepEach ? "У каждого своё" : `Принято: ${shown(row, row.decision!.value)}`}</span>}
              {canReview && <label className="reconcile-pick reconcile-keep"><input type="radio" form={formId} name="value" value={KEEP_EACH} defaultChecked={keep}/>Разные значения верны — у каждого своё</label>}
              {canReview && <form id={formId} action={acceptReconciliationAction}>{hidden("row", row.id)}<PendingSubmitButton className={row.state === "accepted" ? "ghost compact" : "primary compact"} pendingText="Сохраняем…">{row.state === "accepted" ? "Изменить" : "Принять"}</PendingSubmitButton></form>}
              {manual(row, "Другое значение")}</td>
          </tr>;
        })}</tbody></table></div>
    </section>}

    {singles.length > 0 && <section className="panel admin-section">
      <h2>Есть только в одном документе</h2>
      <p className="form-help">Сравнить не с чем (копии одного документа друг друга не подтверждают). Откройте документ, если сомневаетесь, и примите значение.</p>
      <div className="table-wrap"><table className="data-table"><thead><tr><th>Показатель</th><th>Значение</th><th>Документ</th><th/></tr></thead>
        <tbody>{singles.map(row => <tr key={row.id}><td><strong>{row.label}</strong>{vehicleName(row.transportId)}{row.reopened && <small>Значение изменилось — примите заново</small>}</td>
          <td>{shown(row, row.options[0].value)}</td><td>{[...new Set(row.cells.map(cell => cell.title))].join(", ")}</td>
          <td>{canReview && <form action={acceptReconciliationAction}>{hidden("row", row.id)}<input type="hidden" name="value" value={row.options[0].value}/><PendingSubmitButton className="ghost compact" pendingText="Принимаем…">Принять</PendingSubmitButton></form>}
            {manual(row, "Исправить")}</td></tr>)}</tbody></table></div>
      {canReview && singles.length > 1 && <form action={acceptReconciliationAction} className="reconcile-inline">{hidden("singles")}<PendingSubmitButton className="primary compact" pendingText="Принимаем…">Принять все {singles.length}</PendingSubmitButton></form>}
    </section>}

    {accepted.length > 0 && <section className="panel admin-section"><details className="reconcile-accepted">
      <summary><strong>Принято · {accepted.length}</strong> <span className="form-help">Совпало в документах или принято вами. Проверять не нужно — список на случай, если захотите посмотреть или исправить.</span></summary>
      <div className="table-wrap"><table className="data-table"><thead><tr><th>Показатель</th><th>Значение</th><th>Документы</th><th>Как принято</th>{canReview && <th/>}</tr></thead>
        <tbody>{accepted.map(row => <tr key={row.id}><td>{row.label}{vehicleName(row.transportId)}</td><td>{shown(row, row.decision!.value)}</td>
          <td>{[...new Set(row.cells.map(cell => cell.title))].join(", ")}</td><td>{row.decision!.auto ? "совпало — принято само" : row.decision!.keepEach ? "у каждого своё" : "принято вами"}</td>
          {canReview && <td>{manual(row, "Изменить", shown(row, row.decision!.value))}</td>}</tr>)}</tbody></table></div>
    </details></section>}

    <section className="panel admin-section">
      <h2>Документы для сверки · {sources.length}</h2>
      <p className="form-help">Документы поставщика, перевозчика и таможни, которые Nexus прочитал.</p>
      <div className="reconcile-chips">{sources.map(source => <span key={source.id} className="reconcile-chip">{source.title}<small>{statusLabel[source.status] ?? source.status}</small></span>)}</div>
      {reading.length > 0 && <p className="form-help">Ещё не прочитаны: {reading.map(item => item.title).join(", ")}. <Link href={`/shipments/${id}?tab=documents#source-documents`}>Открыть документы</Link></p>}
      {internal.length > 0 && <><h3>Внутренние таблицы · {internal.length}</h3>
        <p className="form-help">План-факт, самоинспекция, расчёты для растаможки и другие таблицы. Хранятся в поставке, в сверку не входят и не считаются «непрочитанными».</p>
        <div className="reconcile-chips">{internal.map(item => <span key={item.id} className="reconcile-chip reconcile-chip-muted">{item.title}</span>)}</div></>}
      {stickers.length > 0 && <><h3>Не участвуют в сверке · {stickers.length}</h3>
        <p className="form-help">Макеты стикеров, фото коробок и этикеток, декларации о соответствии. Хранятся в поставке, в сверку не входят и не распознаются.</p>
        <div className="reconcile-chips">{stickers.map(item => <span key={item.id} className="reconcile-chip reconcile-chip-muted">{item.title}</span>)}</div></>}
    </section>
  </>, `Поставка ${shipment.number} · Документы`);
}
