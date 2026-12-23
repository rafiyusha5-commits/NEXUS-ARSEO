import Link from "next/link";
import { PeriodFilter } from "@/components/period-filter";
import {
  amounts, groupShortages, outcome, outcomeLabels, outcomeTone, quantityText, reasonLabels, viewLabels,
  type ShortageOutcome, type ShortageReport, type ShortageView,
} from "@/lib/sales/order-shortage";

// «Продажи → Недопоставки» (202612230100): what buyers ordered and did not get on time, and what became of it.
const day = (value: string) => value.split("-").reverse().join(".");

export function ShortageReportView({ report, view, today }: { report: ShortageReport; view: ShortageView; today: string }) {
  const rows = report.rows;
  const of = (...kinds: ShortageOutcome[]) => rows.filter(row => kinds.includes(outcome(row)));
  const ours = rows.filter(row => outcome(row) !== "refused");
  const money = amounts(ours);
  const href = (next: ShortageView) => `?${new URLSearchParams({ view: next, from: report.from, to: report.to })}`;
  return <>
    <PeriodFilter action="/sales/shortages" from={report.from} to={report.to} today={today} keep={{ view }}/>
    <section className="shipment-summary-grid">
      <article className="summary-card"><p>Не отгрузили вовремя</p><strong>{ours.length}</strong>
        <small>{money.text}{money.unpriced ? ` · без цены: ${money.unpriced}` : ""}</small></article>
      <article className="summary-card"><p>Ждёт товара</p><strong className={of("waiting").length ? "danger-text" : undefined}>{of("waiting").length}</strong><small>{amounts(of("waiting")).text}</small></article>
      <article className="summary-card"><p>Довезли позже</p><strong>{of("delivered", "part").length}</strong><small>{of("part").length ? `из них часть: ${of("part").length}` : of("delivered").length ? "полностью" : "—"}</small></article>
      <article className="summary-card"><p>Не довезли</p><strong>{of("closed").length}</strong><small>{amounts(of("closed")).text}{of("refused").length ? ` · покупатель отказался: ${of("refused").length}` : ""}</small></article>
    </section>
    <section className="panel admin-section">
      <div className="panel-heading"><div><p className="eyebrow">{day(report.from)} — {day(report.to)}, строки заказов</p><h2>{view === "list" ? "Что не отгрузили" : viewLabels[view]}</h2></div><span className="page-count">{rows.length}</span></div>
      <nav className="operation-tab-list" aria-label="Как показать">{(Object.keys(viewLabels) as ShortageView[]).map(key =>
        <Link key={key} className="operation-tab-button" aria-current={key === view ? "page" : undefined} href={href(key)}>{viewLabels[key]}</Link>)}</nav>
      {!rows.length ? <p className="empty-state">За период всё отгружали полностью.</p> : view === "list"
        ? <div className="import-table-wrap"><table className="import-table stock-cover-table">
            <thead><tr><th>Покупатель и товар</th><th>Заказали</th><th>Отгружаем</th><th>Не хватило</th><th>Что с остатком</th></tr></thead>
            <tbody>{rows.map(row => { const result = outcome(row); return <tr key={row.id}>
              <td><Link href={`/counterparties/${row.customer_id}`}>{row.customer}</Link> · <Link href={`/sales/${row.sale_id}`}>{row.sale_number}</Link><br/>
                <small>{row.sku} · {row.product}</small><br/><small>{day(row.date)}{row.employee ? `, ${row.employee}` : ""}</small>
                <span className="shortage-brief"><strong>не хватило {quantityText(row.short, row.uom)}</strong> <span className={`status ${outcomeTone[result]}`}>{outcomeLabels[result]}</span></span></td>
              <td>{quantityText(row.ordered, row.uom)}</td><td>{quantityText(row.left, row.uom)}</td>
              <td><strong>{quantityText(row.short, row.uom)}</strong><br/><small>{row.amount == null ? "без цены" : `${Number(row.amount).toLocaleString("ru-RU", { maximumFractionDigits: 0 })} ${row.currency ?? ""}`}</small></td>
              <td><span className={`status ${outcomeTone[result]}`}>{outcomeLabels[result]}</span><br/><small>{row.decision === "later"
                ? <>{Number(row.delivered) > 0 && `довезли ${quantityText(row.delivered, row.uom)}`}{Number(row.delivered) > 0 && Number(row.waiting) > 0 && ", "}{Number(row.waiting) > 0 && `ждёт ${quantityText(row.waiting, row.uom)}`}
                    {row.remainder_id && <> · <Link href={`/sales/${row.remainder_id}`}>{row.remainder_number}</Link></>}</>
                : [row.reason && result !== "refused" ? reasonLabels[row.reason] : "", row.note].filter(Boolean).join(" · ")}{row.decision === "later" && row.note ? ` · ${row.note}` : ""}</small></td>
            </tr>; })}</tbody>
          </table></div>
        : <div className="import-table-wrap"><table className="import-table stock-cover-table">
            <thead><tr><th>{view === "customers" ? "Покупатель" : "Товар"}</th><th>Заказов</th><th>Не хватило</th><th>На сумму</th><th>Что с остатком</th></tr></thead>
            <tbody>{groupShortages(rows, view).map(group => <tr key={group.id}>
              <td><Link href={view === "customers" ? `/counterparties/${group.id}` : `/replenishment/stock/${group.id}`}>{group.name}</Link></td>
              <td>{group.orders}</td><td>{view === "customers" ? `строк: ${group.rows.length - group.counts.refused}` : group.quantity}</td><td>{group.money}</td>
              <td>{(Object.keys(group.counts) as ShortageOutcome[]).filter(key => group.counts[key]).map(key => <span key={key}><small>{outcomeLabels[key].toLowerCase()}: {group.counts[key]}</small><br/></span>)}</td>
            </tr>)}</tbody>
          </table></div>}
    </section>
  </>;
}
