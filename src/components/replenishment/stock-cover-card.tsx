import Link from "next/link";
import type { ReactNode } from "react";
import { coverText, day, perDay, pieces, project, stateLabels, stateTone, windowText, type ProductCover } from "@/lib/replenishment/stock-cover";

// The card of one product in «Хватит ли товара» (202612110100): the projection for every warehouse and what it is made
// of — batches, lines on the way, open orders, sales by week.
const batchStatuses: Record<string, string> = { available: "Доступна", quarantine: "Карантин", blocked: "Заблокирована", depleted: "Израсходована" };
const saleStatuses: Record<string, string> = { draft: "Остаток заказа, ждёт товара", reserved: "Зарезервирован", confirmed: "Подтверждён" };

export function StockCoverCard({ cover, horizon, back, historyForm }: { cover: ProductCover; horizon: number; back: string; historyForm?: ReactNode }) {
  const { product } = cover;
  const warehouses = new Map(cover.warehouses.map(w => [w.id, w.name]));
  const rows = cover.rows.map(row => ({ row, p: project(row, cover, horizon * 7) }));
  const weeks: string[] = [];
  for (let d = Date.parse(`${cover.weekly_from}T00:00:00Z`); d <= Date.parse(`${cover.to}T00:00:00Z`); d += 7 * 86_400_000) weeks.push(new Date(d).toISOString().slice(0, 10));
  const salesWarehouses = cover.warehouses.filter(w => cover.weekly.some(x => x.warehouse_id === w.id));
  const weekly = (week: string, warehouse?: string) => cover.weekly.filter(x => x.week === week && (!warehouse || x.warehouse_id === warehouse)).reduce((s, x) => s + Number(x.quantity), 0);
  const incomplete = (week: string) => !cover.complete_from || week < cover.complete_from;
  return <>
    <p><Link href={back}>← К списку</Link></p>
    <section className="panel admin-section">
      <div className="panel-heading"><div><p className="eyebrow">{product.supplier ?? "Поставщик скрыт или не указан"}{product.brand ? ` · ${product.brand}` : ""}</p><h2>{product.sku} · {product.name}</h2></div>
        <Link className="ghost button-link" href={`/products/${product.product_id}`}>Карточка в справочнике</Link></div>
      <p className="form-help">Срок годности {product.shelf_life_days ? `${product.shelf_life_days} дн.` : "не указан"} · короб {product.box_pieces ? `${Number(product.box_pieces).toLocaleString("ru-RU")} шт.` : "не задан"}
        {product.articles.length ? ` · артикул поставщика ${product.articles.join(", ")}` : ""}{product.barcodes.length ? ` · штрихкод ${product.barcodes.join(", ")}` : ""}</p>
      <p className={cover.confirmed ? "form-help" : "setup-notice"}>{windowText(cover)}.{" "}
        {cover.confirmed ? `Продажи в Nexus полные с ${day(cover.complete_from)}.` : "Не указано, с какой даты в Nexus все продажи: средние могут быть занижены."}</p>
      {historyForm}
      <div className="shipment-summary-grid">{rows.map(({ row, p }) => <article className="summary-card" key={row.warehouse_id}>
        <p>{warehouses.get(row.warehouse_id) ?? "—"}</p>
        <strong><span className={`status ${stateTone[p.state]}`}>{stateLabels[p.state]}</span></strong>
        <small>{coverText(p)}</small>
      </article>)}</div>
      <div className="import-table-wrap"><table className="import-table">
        <thead><tr><th>Склад</th><th>Свободно</th><th>Нельзя продать</th><th>В пути</th><th>Продажи</th><th>Хватит</th><th>Состояние</th></tr></thead>
        <tbody>{rows.map(({ row, p }) => <tr key={row.warehouse_id}>
          <td>{warehouses.get(row.warehouse_id) ?? "—"}</td>
          <td>{pieces(Number(row.on_hand) - Number(row.reserved))}<br/><small>на складе {pieces(row.on_hand)}, резерв {pieces(row.reserved)}{row.nearest_expiry ? `, ближайший срок ${day(row.nearest_expiry)}` : ""}</small></td>
          <td>{Number(row.unusable) ? pieces(row.unusable) : "—"}</td>
          <td>{row.inbound.length ? row.inbound.map(x => <span key={`${x.date}:${x.quantity}`}>{pieces(x.quantity)} — {day(x.date)}<br/></span>) : "—"}
            {Number(row.inbound_overdue) > 0 && <small className="danger-text">опаздывает {pieces(row.inbound_overdue)}<br/></small>}
            {Number(row.inbound_undated) > 0 && <small className="danger-text">без даты {pieces(row.inbound_undated)}<br/></small>}
            {Number(row.unconfirmed) > 0 && <small>не подтверждено поставщиком {pieces(row.unconfirmed)}</small>}</td>
          <td>{perDay(p.daily)}<br/><small>за период {pieces(row.sold)}, дней с продажами {row.sale_days}; заказы {pieces(p.orders)}</small></td>
          <td>{coverText(p)}</td>
          <td><span className={`status ${stateTone[p.state]}`}>{stateLabels[p.state]}</span></td>
        </tr>)}</tbody>
      </table></div>
      {!rows.length && <p className="empty-state">По товару нет остатков, поставок, заказов и продаж за период.</p>}
    </section>

    <section className="panel admin-section">
      <div className="panel-heading"><div><p className="eyebrow">Склад</p><h2>Партии</h2></div><span className="page-count">{cover.batches.length}</span></div>
      <div className="import-table-wrap"><table className="import-table">
        <thead><tr><th>Склад</th><th>Партия</th><th>Статус</th><th>На складе</th><th>Годен до</th><th>ОСГ сегодня</th></tr></thead>
        <tbody>{cover.batches.map(b => <tr key={`${b.warehouse_id}:${b.batch}:${b.expiry}`}>
          <td>{warehouses.get(b.warehouse_id) ?? "—"}</td><td>{b.batch}</td>
          <td>{b.expired ? <span className="status status-danger">Срок истёк</span> : <span className={`status ${b.status === "available" ? "success" : "warning"}`}>{batchStatuses[b.status] ?? b.status}</span>}</td>
          <td>{pieces(b.on_hand)}{Number(b.reserved) > 0 && <><br/><small>резерв {pieces(b.reserved)}</small></>}</td>
          <td>{day(b.expiry)}</td><td>{b.shelf_pct == null ? "—" : `${Number(b.shelf_pct).toLocaleString("ru-RU")} %`}</td>
        </tr>)}</tbody>
      </table></div>
      {!cover.batches.length && <p className="empty-state">На складах товара нет.</p>}
    </section>

    <section className="panel admin-section">
      <div className="panel-heading"><div><p className="eyebrow">Закупки</p><h2>В пути и заказано</h2></div><span className="page-count">{cover.inbound.length}</span></div>
      <div className="import-table-wrap"><table className="import-table">
        <thead><tr><th>Поставка</th><th>Склад</th><th>Количество</th><th>Прибытие</th><th>Отметка</th></tr></thead>
        <tbody>{cover.inbound.map((x, i) => {
          const mark = x.quantity == null ? "заказано, поставщик не подтвердил — не считается"
            : x.arrived ? "машина прибыла, ещё не принята" : !x.arrival ? "нет даты прибытия — не считается"
            : x.arrival < cover.as_of ? "дата прошла — не считается, уточните" : "";
          return <tr key={`${x.shipment_id}:${x.vehicle}:${i}`}>
            <td><Link href={`/shipments/${x.shipment_id}`}>{x.shipment_number}</Link>{x.vehicle ? <><br/><small>машина {x.vehicle}</small></> : null}</td>
            <td>{warehouses.get(x.warehouse_id) ?? "—"}</td>
            <td>{x.quantity == null ? <small>заказано {pieces(x.ordered)}</small> : pieces(x.quantity)}</td>
            <td>{day(x.arrival)}</td><td>{mark ? <small className={x.arrived ? undefined : "danger-text"}>{mark}</small> : "—"}</td>
          </tr>;
        })}</tbody>
      </table></div>
      {!cover.inbound.length && <p className="empty-state">Ничего не едет и не заказано.</p>}
    </section>

    <section className="panel admin-section">
      <div className="panel-heading"><div><p className="eyebrow">Продажи</p><h2>Открытые заказы</h2></div><span className="page-count">{cover.orders.length}</span></div>
      <div className="import-table-wrap"><table className="import-table">
        <thead><tr><th>Заказ</th><th>Клиент</th><th>Склад</th><th>Отгрузка</th><th>Количество</th><th>В резерве</th></tr></thead>
        <tbody>{cover.orders.map(o => <tr key={`${o.sale_id}:${o.quantity}`}>
          <td><Link href={`/sales/${o.sale_id}`}>{o.sale_number}</Link><br/><small>{saleStatuses[o.status] ?? o.status}</small></td>
          <td>{o.customer ?? "—"}</td><td>{warehouses.get(o.warehouse_id) ?? "—"}</td>
          <td>{day(o.planned)}{o.planned < cover.as_of && <><br/><small className="danger-text">дата прошла</small></>}</td>
          <td>{pieces(o.quantity)}</td><td>{pieces(o.reserved)}</td>
        </tr>)}</tbody>
      </table></div>
      {!cover.orders.length && <p className="empty-state">Открытых заказов нет.</p>}
    </section>

    <section className="panel admin-section">
      <div className="panel-heading"><div><p className="eyebrow">Отгружено, шт.</p><h2>Продажи по неделям</h2></div></div>
      <p className="form-help">Неделя — с понедельника. Недели до даты полной истории продаж отмечены: в них Nexus знает не все продажи.</p>
      <div className="import-table-wrap"><table className="import-table">
        <thead><tr><th>Неделя</th>{salesWarehouses.map(w => <th key={w.id}>{w.name}</th>)}<th>Всего</th></tr></thead>
        <tbody>{weeks.slice().reverse().map(week => <tr key={week}>
          <td>с {day(week)}{incomplete(week) && <><br/><small>неполные данные</small></>}</td>
          {salesWarehouses.map(w => <td key={w.id}>{weekly(week, w.id) ? weekly(week, w.id).toLocaleString("ru-RU") : "—"}</td>)}
          <td>{weekly(week) ? weekly(week).toLocaleString("ru-RU") : "—"}</td>
        </tr>)}</tbody>
      </table></div>
    </section>
  </>;
}
