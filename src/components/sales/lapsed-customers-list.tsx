import Link from "next/link";
import { day, filterRows, kzt, rhythmReason, stateLabels, stateTone, usualText, type RhythmReport, type RhythmShow } from "@/lib/sales/order-rhythm";

// The list of «Продажи → Перестали заказывать» (202612071400): what the database returned, filtered and laid out.
export function LapsedCustomersList({ report, show, mine, me }: { report: RhythmReport; show: RhythmShow; mine: boolean; me: string }) {
  const rows = filterRows(report, show, mine ? me : null);
  const href = (next: { show?: RhythmShow; mine?: boolean }) => {
    const values = { show, mine, ...next };
    const query = new URLSearchParams({ ...(values.show === "all" ? { show: "all" } : {}), ...(values.mine ? { mine: "1" } : {}) }).toString();
    return `/sales/lapsed-customers${query ? `?${query}` : ""}`;
  };
  const { totals, rules } = report;
  return <>
    <section className="shipment-summary-grid">
      <article className="summary-card"><p>Перестали заказывать</p><strong className={totals.stopped ? "danger-text" : undefined}>{totals.stopped}</strong>
        <small>прошло больше {rules.stopped} обычных интервалов</small></article>
      <article className="summary-card"><p>Задерживаются</p><strong>{totals.late}</strong><small>больше {rules.late.toLocaleString("ru-RU")} обычных интервалов</small></article>
      <article className="summary-card"><p>Обычно заказывают в месяц</p><strong>{kzt(totals.at_risk_month_kzt)}</strong>
        <small>эти клиенты вместе{totals.at_risk_incomplete ? ` · без оценки (нет цены или курса): ${totals.at_risk_incomplete}` : ""}</small></article>
      <article className="summary-card"><p>Всего клиентов с заказами</p><strong>{totals.customers}</strong>
        <small>в ритме {totals.ok} · готовят заказ {totals.draft} · мало заказов {totals.few_orders}</small></article>
    </section>
    <section className="panel admin-section">
      <div className="panel-heading"><div><p className="eyebrow">На {day(report.date)}</p><h2>{show === "all" ? "Все клиенты" : "Требуют звонка"}</h2></div><span className="page-count">{rows.length}</span></div>
      <nav className="operation-tab-list" aria-label="Кого показать">
        <Link className="operation-tab-button" aria-current={show === "attention" ? "page" : undefined} href={href({ show: "attention" })}>Требуют внимания</Link>
        <Link className="operation-tab-button" aria-current={show === "all" ? "page" : undefined} href={href({ show: "all" })}>Все клиенты</Link>
        <Link className="operation-tab-button" aria-current={mine ? "page" : undefined} href={href({ mine: !mine })}>{mine ? "✓ Мои клиенты" : "Мои клиенты"}</Link>
      </nav>
      <p className="form-help">Обычный интервал — середина (медиана) промежутков между последними {rules.window} днями заказов клиента; несколько заказов одного дня (по магазинам сети) — один день. Заказ считается с резерва, черновики и отменённые — нет. «Задерживается» — прошло больше {rules.late.toLocaleString("ru-RU")} обычных интервалов и хотя бы на {rules.late_days} дней больше обычного; «перестал заказывать» — больше {rules.stopped} интервалов и хотя бы на {rules.stopped_days} дней больше. Черновик заказа за последние {rules.draft_days} дней — клиент уже заказывает. С {rules.min_orders} дней заказов ритм известен. «Мои клиенты» — последний заказ оформлял я. Сумма в месяц — средний день заказов в тенге по курсу на дату заказа, пересчитанный на месяц.</p>
      <div className="import-table-wrap"><table className="import-table">
        <thead><tr><th>Клиент</th><th>Состояние</th><th>Обычно</th><th>Почему в списке</th><th>Обычно в месяц</th><th>Кто вёл</th></tr></thead>
        <tbody>{rows.map(row => <tr key={row.customer_id}>
          <td><Link href={`/counterparties/${row.customer_id}`}>{row.customer}</Link><br/><small>заказов: {row.order_days} · первый {day(row.first_order)}</small></td>
          <td><span className={`status ${stateTone[row.state]}`}>{stateLabels[row.state]}</span></td>
          <td>{usualText(row)}</td>
          <td>{rhythmReason(row)}</td>
          <td>{row.month_kzt ? kzt(row.month_kzt) : row.incomplete ? <small>нет цены или курса</small> : "—"}</td>
          <td>{row.manager ?? "—"}</td>
        </tr>)}</tbody>
      </table></div>
      {!rows.length && <p className="empty-state">{show === "all" ? "Клиентов с заказами нет." : "Все клиенты заказывают в своём ритме."}</p>}
    </section>
  </>;
}
