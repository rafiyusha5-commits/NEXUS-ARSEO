import Link from "next/link";
import { PeriodFilter } from "@/components/period-filter";
import {
  basisLabels, classHints, classSummary, day, IDLE_WEEKS, idleReason, kindLabels, money, percent, pieces, products,
  type AbcBasis, type AbcClass, type AbcReport, type AssortmentView, type IdleReport,
} from "@/lib/analytics/assortment";

// The two views of «Аналитика → Ассортимент» (202612071300): what the database returned, laid out; nothing is computed here.
const classTone: Record<AbcClass, string> = { A: "success", B: "info", C: "warning" };

export type Query = (next: Partial<{ view: AssortmentView; basis: AbcBasis; from: string; to: string; weeks: number }>) => string;

export function AbcView({ report, query, today }: { report: AbcReport; query: Query; today: string }) {
  const totals = report.totals;
  const bases = (Object.keys(basisLabels) as AbcBasis[]).filter(key => key === "revenue" || report.amounts);
  const what = report.basis === "profit" ? "прибыли" : "выручки";
  return <>
    <PeriodFilter action="/analytics/assortment" from={report.from} to={report.to} today={today} keep={{ view: "abc", basis: report.basis }}/>
    {bases.length > 1 && <nav className="operation-tab-list" aria-label="Основа анализа">{bases.map(key =>
      <Link key={key} className="operation-tab-button" aria-current={key === report.basis ? "page" : undefined} href={query({ basis: key })}>{basisLabels[key]}</Link>)}</nav>}
    <section className="shipment-summary-grid">
      {(["A", "B", "C"] as AbcClass[]).map(cls => { const summary = classSummary(report, cls); return <article className="summary-card" key={cls}>
        <p>Класс {cls}</p><strong>{products(summary.products)}</strong>
        <small>{summary.productsShare} % ассортимента · {summary.valueShare == null ? "—" : `${summary.valueShare} % ${what}`} · {classHints[cls]}</small>
      </article>; })}
      <article className="summary-card"><p>Выручка без НДС, KZT</p><strong>{money(totals.revenue)}</strong>
        <small>{report.amounts ? `валовая прибыль ${money(totals.profit)}` : "прибыль — с правом на закупочные цены"}
          {totals.incomplete_lines ? ` · строк без полных данных: ${totals.incomplete_lines}` : ""}</small></article>
    </section>
    <section className="panel admin-section">
      <div className="panel-heading"><div><p className="eyebrow">{day(report.from)} — {day(report.to)}, в тенге</p><h2>Товары по доле {what}</h2></div><span className="page-count">{report.rows.length}</span></div>
      <p className="form-help">Класс A — товары, которые вместе дают первые {report.borders.a} % {what}, B — следующие {report.borders.b - report.borders.a} %, C — остальные; товар, на котором проходит граница, входит в старший класс. Продажи — отгрузки периода без НДС по официальному курсу на дату отгрузки, возвраты уменьшают период возврата (как в отчёте о прибыльности). Прибыль считается только по строкам с полными данными; убыточный товар всегда в классе C.{report.stock ? " Остаток — свободный (без резерва) на реальных складах сейчас." : ""}</p>
      <div className="import-table-wrap"><table className="import-table">
        <thead><tr><th>Класс</th><th>Товар</th><th>Штук</th><th>Выручка</th><th>Доля</th><th>Накоплено</th>
          {report.amounts && <><th>Прибыль</th><th>Маржа</th><th>Класс по {report.basis === "profit" ? "выручке" : "прибыли"}</th></>}
          <th>Клиентов</th>{report.stock && <th>Остаток, шт.</th>}</tr></thead>
        <tbody>{report.rows.map(row => {
          const share = report.basis === "profit" ? row.profit_share_pct : row.revenue_share_pct;
          const cumulative = report.basis === "profit" ? row.profit_cum_pct : row.revenue_cum_pct;
          const other = report.basis === "profit" ? row.revenue_class : row.profit_class;
          const loss = row.profit != null && Number(row.profit) < 0;
          return <tr key={row.product_id} className={row.incomplete_lines ? "has-error" : ""}>
            <td>{row.class ? <span className={`status ${classTone[row.class]}`}>{row.class}</span> : "—"}</td>
            <td><Link href={`/products/${row.product_id}`}>{row.sku}</Link> · {row.name}<br/><small>{row.brand}{row.incomplete_lines ? ` · без полных данных строк: ${row.incomplete_lines}` : ""}</small></td>
            <td>{pieces(row.pieces)}</td><td>{money(row.revenue)}</td><td>{percent(share)}</td><td>{percent(cumulative)}</td>
            {report.amounts && <><td className={loss ? "danger-text" : ""}>{money(row.profit)}</td><td>{percent(row.margin_pct)}</td>
              <td>{other ? <span className={`status ${loss ? "status-danger" : classTone[other]}`}>{loss ? "убыток" : other}</span> : "—"}</td></>}
            <td>{row.customers}</td>{report.stock && <td className={row.class === "A" && Number(row.stock_pieces) === 0 ? "danger-text" : ""}>{pieces(row.stock_pieces)}</td>}
          </tr>;
        })}</tbody>
      </table></div>
      {!report.rows.length && <p className="empty-state">За период отгрузок нет.</p>}
    </section>
  </>;
}

export function IdleView({ report, query }: { report: IdleReport; query: Query }) {
  const { idle, overstock, stock } = report.totals;
  return <>
    <nav className="operation-tab-list" aria-label="Сколько недель без продаж">{IDLE_WEEKS.map(value =>
      <Link key={value} className="operation-tab-button" aria-current={value === report.weeks ? "page" : undefined} href={query({ weeks: value })}>{value} недель</Link>)}</nav>
    <section className="shipment-summary-grid">
      <article className="summary-card"><p>Не продаётся {report.weeks} недель и дольше</p><strong>{report.amounts ? `${money(idle.cost_kzt)} ₸` : products(idle.products)}</strong>
        <small>{products(idle.products)} · {pieces(idle.pieces)} шт.{idle.incomplete ? ` · без себестоимости или курса: ${idle.incomplete}` : ""}</small></article>
      <article className="summary-card"><p>Лишний запас (больше {report.cover_weeks} недель продаж)</p><strong>{report.amounts ? `${money(overstock.cost_kzt)} ₸` : products(overstock.products)}</strong>
        <small>{products(overstock.products)} · {pieces(overstock.pieces)} шт.{overstock.incomplete ? ` · без себестоимости или курса: ${overstock.incomplete}` : ""}</small></article>
      <article className="summary-card"><p>Весь свободный остаток</p><strong>{report.amounts ? `${money(stock.cost_kzt)} ₸` : products(stock.products)}</strong>
        <small>{products(stock.products)} · {pieces(stock.pieces)} шт.</small></article>
    </section>
    <section className="panel admin-section">
      <div className="panel-heading"><div><p className="eyebrow">На {day(report.date)}{report.amounts ? ", по себестоимости в тенге" : ""}</p><h2>Замороженные деньги</h2></div><span className="page-count">{report.rows.length}</span></div>
      <p className="form-help">Свободный остаток — на складе без резерва под заказы, без товара в пути. «Не продаётся» — нет отгрузок {report.weeks} недель, считая от последней отгрузки или от прихода самой старой партии на складе, если она пришла позже: только что привезённый товар сюда не попадает. «Лишний запас» — остатка хватит больше чем на {report.cover_weeks} недель при темпе отгрузок последних 13 недель. Деньги — себестоимость партий по официальному курсу на сегодня, как в отчёте о сроках годности.</p>
      <div className="import-table-wrap"><table className="import-table">
        <thead><tr><th>Вид</th><th>Товар</th><th>Остаток, шт.</th>{report.amounts && <th>Себестоимость, ₸</th>}<th>Почему в списке</th><th>Ближайший срок</th><th>Отметки</th></tr></thead>
        <tbody>{report.rows.map(row => <tr key={row.product_id} className={row.incomplete ? "has-error" : ""}>
          <td><span className={`status ${row.kind === "idle" ? "warning" : "info"}`}>{kindLabels[row.kind]}</span></td>
          <td><Link href={`/products/${row.product_id}`}>{row.sku}</Link> · {row.name}<br/><small>{row.brand}</small></td>
          <td>{pieces(row.pieces)}</td>{report.amounts && <td>{money(row.cost_kzt)}</td>}
          <td>{idleReason(row, report.weeks)}</td>
          <td>{day(row.nearest_expiry)}</td>
          <td><small>{[row.warehouses > 1 ? `складов: ${row.warehouses}` : "", row.held ? "есть карантин или блок" : "", row.in_program ? "уже в промо или распродаже" : "",
            row.incomplete ? "без себестоимости или курса" : ""].filter(Boolean).join(" · ") || "—"}</small></td>
        </tr>)}</tbody>
      </table></div>
      {!report.rows.length && <p className="empty-state">Товара без продаж и лишнего запаса нет.</p>}
    </section>
  </>;
}
