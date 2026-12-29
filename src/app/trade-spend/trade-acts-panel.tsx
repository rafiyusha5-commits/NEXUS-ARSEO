import type { ReactNode } from "react";
import { PendingSubmitButton } from "@/components/pending-submit-button";
import { money } from "@/lib/analytics/profitability";
import { ACT_STATUS, KIND_LABELS, PAYMENT_STATUS, type PaymentKind, type TradeAct } from "@/lib/trade-spend/labels";
import { dismissTradeAct, postTradeAct, readTradeActs } from "./actions";

// Chains' acts of completed works (202612061100) on the tab «Выплаты сетям»: upload the PDFs, check what Nexus read
// and suggested for every line, post the act as draft payments.
type Customer = { id: string; short_name: string | null; legal_name: string };
type Program = { id: string; name: string; version: number; starts_on: string; ends_on: string };

const date = (value: string | null | undefined) => value ? new Intl.DateTimeFormat("ru-RU", { timeZone: "Asia/Almaty" }).format(new Date(`${value}T00:00:00`)) : "—";

export function TradeActsPanel({ acts, customers, programs, canManage, hidden }: {
  acts: TradeAct[]; customers: Customer[]; programs: Program[]; canManage: boolean; hidden: ReactNode;
}) {
  const open = acts.filter(act => act.status === "new");
  const handled = acts.filter(act => act.status !== "new");
  return <section className="panel admin-section">
    <div className="panel-heading"><div><p className="eyebrow">АВР сетей и их агентов (форма Р-1, PDF)</p><h2>Акты сетей</h2></div><span className="page-count">{open.length}</span></div>
    <p className="form-help">Nexus читает из акта исполнителя и его БИН, номер, дату и строки услуг с суммой и НДС. Для каждой строки он предлагает сеть (названную в строке — агент перечисляет сети, за которые выставляет, — иначе исполнителя по БИН), вид выплаты, период (месяцы из строки, иначе месяц акта) и для акционного бонуса — промо этой сети за этот период. Проверьте строки и создайте черновики выплат; утверждает их Директор или Исполнительный директор. Логистика, реклама и аренда оборудования считаются маркетингом. Тот же акт второй раз не загрузится.</p>
    {canManage && <form action={readTradeActs} className="reference-form">{hidden}
      <label>PDF-акты (до 10 за раз)<input type="file" name="files" accept=".pdf,application/pdf" multiple required/></label>
      <PendingSubmitButton pendingText="Читаем акты…" className="primary">Прочитать акты</PendingSubmitButton>
    </form>}
    {open.map(act => <ActForm key={act.id} act={act} customers={customers} programs={programs} canManage={canManage} hidden={hidden}/>)}
    {!open.length && <p className="empty-state">Неразобранных актов нет.</p>}
    {handled.length > 0 && <details>
      <summary>Разобранные и отложенные за 60 дней: {handled.length}</summary>
      <div className="import-table-wrap"><table className="import-table">
        <thead><tr><th>Акт</th><th>Исполнитель</th><th>Сумма</th><th>Статус</th><th>Строки</th></tr></thead>
        <tbody>{handled.map(act => <tr key={act.id}>
          <td>№ {act.act_number} от {date(act.act_date)}<br/><small>{act.file_name}</small></td>
          <td>{act.executor ?? act.executor_name}</td>
          <td>{money(act.lines_total)} ₸</td>
          <td>{ACT_STATUS[act.status]}{act.dismissal_reason && <><br/><small>{act.dismissal_reason}</small></>}</td>
          <td>{act.lines.map(line => <div key={line.id}><small>{line.line_no}. {line.decision === "payment"
            ? `выплата: ${PAYMENT_STATUS[line.payment_status ?? ""] ?? line.payment_status ?? "—"}` : line.decision === "skipped" ? "не создавалась" : "—"}</small></div>)}</td>
        </tr>)}</tbody>
      </table></div>
    </details>}
  </section>;
}

function ActForm({ act, customers, programs, canManage, hidden }: {
  act: TradeAct; customers: Customer[]; programs: Program[]; canManage: boolean; hidden: ReactNode;
}) {
  const linesTotal = Number(act.lines_total ?? 0);
  const total = act.total == null ? null : Number(act.total);
  return <article className="panel admin-section">
    <p><strong>{act.executor ?? act.executor_name}</strong> · БИН {act.executor_bin} · акт № {act.act_number} от {date(act.act_date)} · {money(act.total ?? act.lines_total)} ₸{act.vat_total && <>, в т. ч. НДС {money(act.vat_total)}</>}</p>
    <p className="form-help">{act.contract && <>Договор: {act.contract} · </>}Файл: {act.file_name}</p>
    {!act.executor_id && <p className="load-warning-text">Исполнителя с БИН {act.executor_bin} нет в справочнике контрагентов: выберите сеть в каждой строке или заведите контрагента.</p>}
    {total != null && Math.abs(total - linesTotal) >= 0.01 && <p className="load-warning-text">Сумма строк {money(linesTotal)} ₸ не равна итогу акта {money(total)} ₸ — сверьте с PDF.</p>}
    {act.similar_payments > 0 && <p className="load-warning-text">Уже есть выплаты с номером {act.act_number} от {date(act.act_date)}: проверьте, не внесён ли акт вручную, и не создавайте такие строки ещё раз.</p>}
    <form action={postTradeAct}>{hidden}<input type="hidden" name="act_id" value={act.id}/>
      <div className="import-table-wrap"><table className="import-table">
        <thead><tr><th>Строка акта</th><th>Сумма с НДС</th><th>Вид</th><th>Сеть</th><th>Период</th><th>Промо</th></tr></thead>
        <tbody>{act.lines.map(line => {
          const suggested = new Set(line.promotions.map(promotion => promotion.id));
          const others = programs.filter(program => !suggested.has(program.id));
          return <tr key={line.id} className={line.kind === "promo_bonus" && line.promotions.length !== 1 ? "has-error" : ""}>
            <td>{line.line_no}. {line.description}<input type="hidden" name="line_id" value={line.id}/>
              {line.chain_name && !line.chain_found && <><br/><small className="load-warning-text">Сеть «{line.chain_name}» не нашли в справочнике{line.customer_id ? " — предложен исполнитель" : ""}</small></>}</td>
            <td>{money(line.amount)}<br/><small>НДС {money(line.vat_amount)}</small></td>
            <td><select name={`kind_${line.id}`} defaultValue={line.kind} aria-label="Вид выплаты" disabled={!canManage}>
              {(Object.keys(KIND_LABELS) as PaymentKind[]).map(kind => <option key={kind} value={kind}>{KIND_LABELS[kind]}</option>)}
              <option value="skip">Не создавать (уже внесено)</option></select></td>
            <td><select name={`customer_${line.id}`} defaultValue={line.customer_id ?? ""} aria-label="Сеть" disabled={!canManage}>
              <option value="">Выберите сеть</option>
              {line.customer_id && !customers.some(customer => customer.id === line.customer_id) && <option value={line.customer_id}>{act.executor ?? act.executor_name}</option>}
              {customers.map(customer => <option key={customer.id} value={customer.id}>{customer.short_name || customer.legal_name}</option>)}</select>
              {line.customer_id && <><br/><small>{line.chain_found ? "по названию в строке" : "исполнитель по БИН"}</small></>}</td>
            <td><input type="date" name={`start_${line.id}`} defaultValue={line.period_start} aria-label="Период с" disabled={!canManage}/>
              <input type="date" name={`end_${line.id}`} defaultValue={line.period_end} aria-label="Период по" disabled={!canManage}/></td>
            <td><select name={`program_${line.id}`} defaultValue={line.kind === "promo_bonus" && line.promotions.length === 1 ? line.promotions[0].id : ""} aria-label="Промо" disabled={!canManage}>
              <option value="">Не относится к промо</option>
              {line.promotions.length > 0 && <optgroup label="Промо этой сети за период">
                {line.promotions.map(promotion => <option key={promotion.id} value={promotion.id}>{promotion.name} · v{promotion.version} · {date(promotion.starts_on)}–{date(promotion.ends_on)}</option>)}</optgroup>}
              {others.length > 0 && <optgroup label="Другие промо">
                {others.map(program => <option key={program.id} value={program.id}>{program.name} · v{program.version} · {date(program.starts_on)}–{date(program.ends_on)}</option>)}</optgroup>}
            </select>
              {line.kind === "promo_bonus" && <><br/><small className={line.promotions.length === 1 ? "" : "load-warning-text"}>{line.promotions.length === 1
                ? "подобрано по периоду" : line.promotions.length ? `за период ${line.promotions.length} промо — выберите` : "промо этой сети за период нет — заведите промо или выберите другой вид"}</small></>}</td>
          </tr>;
        })}</tbody>
      </table></div>
      {canManage && <PendingSubmitButton pendingText="Создаём…" className="primary">Создать черновики выплат</PendingSubmitButton>}
    </form>
    {canManage && <form action={dismissTradeAct} className="inline-form">{hidden}<input type="hidden" name="act_id" value={act.id}/>
      <input name="reason" required minLength={3} maxLength={500} placeholder="Причина: не наш акт, внесён вручную…" aria-label="Причина"/>
      <PendingSubmitButton pendingText="…" className="ghost">Отложить акт</PendingSubmitButton></form>}
  </article>;
}
