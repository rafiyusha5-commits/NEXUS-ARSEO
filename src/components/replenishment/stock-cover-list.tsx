import Link from "next/link";
import type { ReactNode } from "react";
import {
  WEEK_OPTIONS, countStates, coverHref, coverLines, coverText, day, perDay, pieces, stateLabels, stateTone, windowText,
  type CoverFilters, type CoverReport,
} from "@/lib/replenishment/stock-cover";

// «Закупки → Хватит ли товара» (202612110100): what the database returned, filtered by the article and laid out;
// historyForm — the form of the date of the complete history, rendered by the page (it holds a server action).
export function StockCoverList({ report, filters, historyForm }: { report: CoverReport; filters: CoverFilters; historyForm?: ReactNode }) {
  const all = coverLines(report, { ...filters, q: "", show: "all" });
  const counts = countStates(all);
  const lines = coverLines(report, filters);
  const warehouses = new Map(report.warehouses.map(w => [w.id, w.name]));
  const card = (productId: string) => {
    const q = new URLSearchParams({ ...(filters.weeks !== 8 ? { weeks: String(filters.weeks) } : {}), ...(filters.horizon !== 8 ? { horizon: String(filters.horizon) } : {}) }).toString();
    return `/replenishment/stock/${productId}${q ? `?${q}` : ""}`;
  };
  return <>
    <section className="shipment-summary-grid">
      <article className="summary-card"><p>Нет в наличии</p><strong className={counts.out ? "danger-text" : undefined}>{counts.out}</strong><small>товар и склад, где продавать уже нечего</small></article>
      <article className="summary-card"><p>Закончится до прихода</p><strong className={counts.gap ? "danger-text" : undefined}>{counts.gap}</strong><small>в ближайшие {filters.horizon} недель, приход позже</small></article>
      <article className="summary-card"><p>Скоро закончится</p><strong>{counts.soon}</strong><small>в ближайшие {filters.horizon} недель, прихода нет</small></article>
      <article className="summary-card"><p>Хватает</p><strong>{counts.ok}</strong><small>дольше {filters.horizon} недель{counts.idle ? ` · без продаж ${counts.idle}` : ""}</small></article>
    </section>

    <section className={report.confirmed ? "panel admin-section" : "panel admin-section setup-notice"} aria-label="Полнота истории продаж">
      <p><strong>{windowText(report)}.</strong>{" "}
        {report.confirmed
          ? <>Продажи в Nexus полные с {day(report.complete_from)} — указал(а) {report.set_by ?? "сотрудник"}: «{report.reason}».</>
          : <>Не указано, с какой даты в Nexus все продажи. Пока часть продаж идёт мимо Nexus, средние продажи занижены, а запаса «хватит» дольше, чем на деле.</>}
      </p>
      {historyForm}
    </section>

    <section className="panel admin-section">
      <div className="panel-heading"><div><p className="eyebrow">На {day(report.as_of)}</p><h2>{filters.q ? "Поиск товара" : filters.show === "all" ? "Все товары" : "Требуют внимания"}</h2></div><span className="page-count">{lines.length}</span></div>
      <form className="catalog-filters" action="/replenishment/stock">
        <label className="catalog-search">Артикул, штрихкод или название<input name="q" defaultValue={filters.q} placeholder="Например, 401901"/></label>
        <label>Поставщик<select name="supplier" defaultValue={filters.supplier}><option value="">Все поставщики</option>{report.suppliers.map(s => <option value={s.id} key={s.id}>{s.name}</option>)}</select></label>
        <label>Склад<select name="warehouse" defaultValue={filters.warehouse}><option value="">Все склады</option>{report.warehouses.map(w => <option value={w.id} key={w.id}>{w.name}</option>)}</select></label>
        <label>Продажи за<select name="weeks" defaultValue={String(filters.weeks)}>{WEEK_OPTIONS.map(w => <option value={w} key={w}>{w} недель</option>)}</select></label>
        <label>«Скоро» — в ближайшие<select name="horizon" defaultValue={String(filters.horizon)}>{WEEK_OPTIONS.map(w => <option value={w} key={w}>{w} недель</option>)}</select></label>
        {filters.show === "all" && <input type="hidden" name="show" value="all"/>}
        <button className="primary" type="submit">Показать</button>
        {(filters.q || filters.supplier || filters.warehouse) && <Link className="ghost button-link" href={coverHref(filters, { q: "", supplier: "", warehouse: "" })}>Сбросить</Link>}
      </form>
      {!filters.q && <nav className="operation-tab-list" aria-label="Что показать">
        <Link className="operation-tab-button" aria-current={filters.show === "attention" ? "page" : undefined} href={coverHref(filters, { show: "attention" })}>Требуют внимания</Link>
        <Link className="operation-tab-button" aria-current={filters.show === "all" ? "page" : undefined} href={coverHref(filters, { show: "all" })}>Все товары</Link>
      </nav>}
      <p className="form-help">Свободно — на складе минус резерв под заказы; карантин, блок и просроченные партии не считаются. В пути — подтверждённые поставщиком строки импорта, ещё не принятые; опоздавшие машины и строки без даты не считаются, пока не уточнят дату. Расчёт как в «Автозаказе»: за первые дни расходуется больше из двух — средние продажи или открытые заказы к этой дате; приходы добавляются в свои даты. Возвраты продажи не уменьшают.</p>
      <div className="import-table-wrap"><table className="import-table stock-cover-table">
        <thead><tr><th>Товар, склад и сколько хватит</th><th>Свободно</th><th>В пути</th><th>Продажи</th></tr></thead>
        <tbody>{lines.map(line => {
          const p = line.projection;
          const late = Number(line.inbound_overdue) + Number(line.inbound_undated);
          return <tr key={`${line.product_id}:${line.warehouse_id}`}>
            <td><Link href={card(line.product_id)}>{line.sku}</Link> {line.name}<br/><small>{line.supplier ?? "поставщик скрыт или не указан"}</small><br/>
              <strong>{warehouses.get(line.warehouse_id) ?? "—"}</strong> <span className={`status ${stateTone[p.state]}`}>{stateLabels[p.state]}</span><br/>{coverText(p)}</td>
            <td>{pieces(Number(line.on_hand) - Number(line.reserved))}<br/><small>на складе {pieces(line.on_hand)}, резерв {pieces(line.reserved)}</small></td>
            <td>{p.inbound ? <>{pieces(p.inbound)}<br/><small>первый {day(line.inbound[0]?.date)}</small></> : "—"}{late > 0 && <><br/><small className="danger-text">без надёжной даты {pieces(late)}</small></>}</td>
            <td>{perDay(p.daily)}<br/><small>заказы {pieces(p.orders)}</small></td>
          </tr>;
        })}</tbody>
      </table></div>
      {!lines.length && <p className="empty-state">{filters.q
        ? "Такого товара нет или по нему нет ни остатков, ни поставок, ни заказов, ни продаж. Проверьте артикул."
        : filters.show === "all" ? "Нет товаров с остатками, поставками, заказами или продажами." : "Ничего не заканчивается в ближайшие недели."}</p>}
    </section>
  </>;
}
