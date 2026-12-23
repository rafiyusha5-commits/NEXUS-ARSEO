import Link from "next/link";
import { quantityText, reasonLabels, type ShortageReason } from "@/lib/sales/order-shortage";

// What did not leave with the order (202612230100): on «Товары» of the order, and one line above the tabs of both orders.
export type LinkedOrder = { id: string; sale_number: string; status: string; planned_shipment_date: string };
export type OrderShortage = {
  id: string; uom: string; quantity_before: number | string; quantity_left: number | string; decision: "later" | "closed"; reason: ShortageReason | null;
  note: string | null; remainder_sale_id: string | null; created_at: string; sku: string; product: string; employee: string | null;
};
const statuses: Record<string, string> = { draft: "ждёт товара", reserved: "зарезервирован", confirmed: "подтверждён", shipped: "отгружен", cancelled: "отменён" };
const day = (value: string) => value.split("-").reverse().join(".");
const open = (order: LinkedOrder) => ["draft", "reserved", "confirmed"].includes(order.status);

export function RemainderNotice({ parent, rests, cancelled }: { parent: LinkedOrder | null; rests: LinkedOrder[]; cancelled: boolean }) {
  const waiting = rests.filter(open);
  return <>
    {parent && <p className="fold-notice fold-notice-info"><strong>Остаток заказа <Link href={`/sales/${parent.id}`}>{parent.sale_number}</Link>.</strong> Цены — как в первом заказе.</p>}
    {waiting.length > 0 && <p className={`fold-notice ${cancelled ? "fold-notice-warning" : "fold-notice-info"}`}>
      <strong>Остаток довезём позже:</strong> {waiting.map((order, index) => <span key={order.id}>{index > 0 && ", "}<Link href={`/sales/${order.id}`}>{order.sale_number}</Link> — {statuses[order.status]}, план {day(order.planned_shipment_date)}</span>)}.
      {cancelled && " Этот заказ отменён — если остаток тоже не нужен, отмените и его."}</p>}
  </>;
}

export function OrderShortages({ shortages, orders }: { shortages: OrderShortage[]; orders: LinkedOrder[] }) {
  if (!shortages.length) return null;
  return <section className="panel admin-section"><div className="panel-heading"><div><p className="eyebrow">Не вошло в отгрузку</p><h2>Недопоставка</h2></div><span className="page-count">{shortages.length}</span></div>
    <div className="reference-list">{shortages.map(row => {
      const rest = Number(row.quantity_before) - Number(row.quantity_left);
      const order = row.decision === "later" ? orders.find(item => item.id === row.remainder_sale_id) : undefined;
      return <article className="reference-row" key={row.id}>
        <div><strong>{row.sku} · {row.product}</strong><small>было {quantityText(row.quantity_before, row.uom)} · отгружаем {quantityText(row.quantity_left, row.uom)}</small></div>
        <div><strong>{quantityText(rest, row.uom)}</strong><small>{row.decision === "later"
          ? <>довезти позже{order && <> · <Link href={`/sales/${order.id}`}>{order.sale_number}</Link>, {statuses[order.status]}</>}</>
          : `закрыто: ${row.reason ? reasonLabels[row.reason] : "—"}`}{row.note ? ` · ${row.note}` : ""}</small></div>
      </article>;
    })}</div></section>;
}
