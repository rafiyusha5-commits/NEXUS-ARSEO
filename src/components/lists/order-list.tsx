"use client";

import Link from "next/link";
import { useMemo } from "react";
import { ListSearch, type ListRow } from "@/components/lists/list-search";
import { dayText } from "@/lib/ui/format";
import { searchText, type ListFilter } from "@/lib/ui/list-search";

const STATUS: Record<string, string> = { draft: "Черновик", reserved: "Зарезервирован", confirmed: "Подтверждён", shipped: "Отгружен", cancelled: "Отменён" };
const FILTERS: readonly ListFilter[] = Object.entries(STATUS).map(([code, label]) => ({ code, label }));

export type OrderRow = { id: string; number: string; customer: string; /** Legal name, when the short one is shown. */ legal: string | null; status: string; warehouse: string; warehouseName: string; date: string;
  /** «Остаток заказа» of a partial shipment: the number of the order it came from, "" when it is not known. */ restOf: string | null };

/** Register of customer orders. */
export function OrderList({ orders }: { orders: readonly OrderRow[] }) {
  const rows = useMemo<ListRow[]>(() => orders.map(order => {
    const status = STATUS[order.status] ?? order.status, rest = order.restOf === null ? "" : ` · остаток заказа ${order.restOf}`;
    return { id: order.id, keys: [order.status], text: searchText(order.number, order.customer, order.legal, status, rest, order.warehouse, order.warehouseName, dayText(order.date)),
      node: <Link className="reference-row" href={`/sales/${order.id}`}><div><strong>{order.number}</strong><small>{order.customer}{rest}</small></div><span className="status">{status}</span><span className="reference-meta">{order.warehouse} · {dayText(order.date)}</span></Link> };
  }), [orders]);
  return <ListSearch label="Найти заказ" placeholder="Номер, покупатель или дата" nouns={["заказ", "заказа", "заказов"]} all="Показать все заказы" filters={FILTERS} rows={rows}/>;
}
