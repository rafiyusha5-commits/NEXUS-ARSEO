"use client";

import Link from "next/link";
import { useMemo } from "react";
import { ListSearch, type ListRow } from "@/components/lists/list-search";
import { BUSINESS_TIME_ZONE } from "@/lib/dates/business-day";
import { BY_PRODUCT_CARD, byProductCard, shelfLifeText } from "@/lib/shelf-life/percent";
import { dayText } from "@/lib/ui/format";
import { searchText, type ListFilter } from "@/lib/ui/list-search";

const UNITS: Record<string, string> = { piece: "шт.", box: "кор.", layer: "слой", pallet: "пал.", truck: "фура" };
const STATES: Record<string, string> = { normal: "Норма", warning: "Менее 90 дней", critical: "Менее 30 дней", expired: "Просрочено", quarantine: "Карантин", blocked: "Заблокировано" };
const FILTERS: readonly ListFilter[] = ["expired", "critical", "warning", "quarantine", "blocked"].map(code => ({ code, label: STATES[code] }));

/** A row of the view inventory_fifo_status: the balance of a batch in a place. */
export type StockBalance = { balance_id: string; batch_id: string; batch_number: string; received_at: string | null; manufacture_date: string | null; expiry_date: string | null; status_reason: string | null; internal_sku: string; product_name: unknown; brand: string | null;
  warehouse_id: string; warehouse_code: string; warehouse_name: unknown; location_code: string | null; uom: string; quantity_on_hand: number | string; quantity_available: number | string; days_remaining: number | null;
  shelf_life_percent: number | string | null; shelf_life_state: string; fifo_rank: number | null };

const nameOf = (value: unknown) => { const names = (value && typeof value === "object" ? value : {}) as Record<string, unknown>; return String(names.ru ?? names.en ?? "—"); };
const day = (value: string | null) => value ? dayText(value) : "—";
// The moment of receiving, as a day in Kazakhstan: the same on the server and in the browser.
const received = new Intl.DateTimeFormat("ru-RU", { timeZone: BUSINESS_TIME_ZONE });
const quantity = (value: number | string) => Number(value).toLocaleString("ru-RU");

/** Balances by batch, warehouse and place in the order of FIFO. */
export function StockList({ balances }: { balances: readonly StockBalance[] }) {
  const rows = useMemo<ListRow[]>(() => balances.map(row => ({
    id: row.balance_id, keys: [row.shelf_life_state],
    text: searchText(row.internal_sku, row.product_name, row.brand, row.batch_number, row.warehouse_code, row.warehouse_name, row.location_code, day(row.expiry_date), STATES[row.shelf_life_state]),
    node: <tr className={`shelf-${row.shelf_life_state}`}><td><span className="fifo-rank">{row.fifo_rank}</span></td>
      <td><strong>{row.internal_sku}</strong><small>{nameOf(row.product_name)}</small></td>
      <td><Link className="inventory-batch-link" href={`/inventory/${row.batch_id}`} prefetch={false}><strong>{row.batch_number}</strong><small>Получено {row.received_at ? received.format(new Date(row.received_at)) : "—"} · открыть →</small></Link></td>
      <td><Link className="inventory-batch-link" href={`/warehouses/${row.warehouse_id}`} prefetch={false}><strong>{row.warehouse_code}</strong><small>{row.location_code || "Без зоны"}</small></Link></td>
      <td><strong>{quantity(row.quantity_available)} {UNITS[row.uom] ?? row.uom}</strong><small>Всего: {quantity(row.quantity_on_hand)}</small></td>
      <td><strong>{day(row.expiry_date)}</strong><small>{row.days_remaining} дней</small></td>
      <td><strong>{shelfLifeText(row)}</strong>{byProductCard(row) && <small>{BY_PRODUCT_CARD}</small>}</td>
      <td><span className="status">{STATES[row.shelf_life_state] ?? row.shelf_life_state}</span>{row.status_reason && <small>{row.status_reason}</small>}</td></tr>,
  })), [balances]);
  return <ListSearch label="Найти остаток" placeholder="Артикул, товар, партия или склад" nouns={["строка", "строки", "строк"]} all="Показать все остатки" filters={FILTERS} rows={rows}
    wrapClass="inventory-table-wrap" tableClass="inventory-table" head={<tr><th>FIFO</th><th>Товар</th><th>Партия</th><th>Склад / зона</th><th>Остаток</th><th>Срок годности</th><th>ОСГ</th><th>Состояние</th></tr>}/>;
}
