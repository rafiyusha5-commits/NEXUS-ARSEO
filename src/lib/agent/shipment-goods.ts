// «Какая сумма по заказу AB-12?», «…в первой машине?» (owner request 02.01.2027). The order of a supplier is a code inside
// a shipment (src/lib/shipments/order-codes.ts), and its amount is on the card of the shipment; the assistant looked for
// it among the customers' orders and had no amount to name. The same lines, prices and sums as on the card. Pure module.
import { isOrderCode, codeVariants, sameCode } from "../shipments/code-search.ts";
import { amountsByCurrency } from "../shipments/line-amounts.ts";
import { shipmentOrderCodes } from "../shipments/order-codes.ts";
import { shipmentStatusLabel } from "./labels.ts";

export type GoodsShipment = { id: string; shipment_number: string; project_code: string | null; status: string; currency: string | null };
export type GoodsLine = { truck: number | null; order_code: string | null; uom: string; quantity: number | string; price: number | string | null; currency: string | null };
export type ShipmentGoods = { shipments: (GoodsShipment & { lines: GoodsLine[] })[]; cancelled: string[] };

const MAX_SHIPMENTS = 3;
const UNIT: Record<string, string> = { piece: "шт.", box: "кор.", layer: "слоёв", pallet: "пал.", truck: "маш." };
const orderOf = (shipment: GoodsShipment, asked: string | null) => asked === null ? null : shipmentOrderCodes(shipment.project_code).find(code => sameCode(asked, code)) ?? null;

/** What the database found by a part of the text → the shipments that were meant. «AB-1» is not «AB-12». A cancelled
 *  shipment is taken only when there is no other: its goods usually moved to the next one. */
export function goodsShipments<T extends GoodsShipment>(found: readonly T[], asked: string | null): { shipments: T[]; cancelled: string[] } {
  const meant = asked === null || !isOrderCode(asked) ? [...found] : found.filter(shipment => orderOf(shipment, asked) !== null
    || codeVariants(asked).some(variant => shipment.shipment_number.toLowerCase().includes(variant.toLowerCase())));
  const live = meant.filter(shipment => shipment.status !== "cancelled");
  return { shipments: (live.length ? live : meant).slice(0, MAX_SHIPMENTS), cancelled: live.length ? meant.filter(shipment => shipment.status === "cancelled").map(shipment => shipment.shipment_number) : [] };
}

export function shipmentGoodsReport(goods: ShipmentGoods, asked: string | null) {
  const rows = goods.shipments.flatMap(shipment => {
    const codes = shipmentOrderCodes(shipment.project_code), order = orderOf(shipment, asked);
    // A shipment of one order: its lines have no order code of their own.
    const all = shipment.lines.map(line => ({ ...line, order: line.order_code ?? (codes.length === 1 ? codes[0] : null) })), lines = all.filter(line => order === null || line.order === order);
    // The sum of one order says nothing about the lines whose order nobody has named yet.
    const unnamed = order === null ? 0 : all.filter(line => line.order === null).length;
    const row = (truck: string, code: string | null, part: typeof lines) => {
      const quantities = new Map<string, number>();
      for (const line of part) quantities.set(line.uom, (quantities.get(line.uom) ?? 0) + Number(line.quantity));
      return {
        shipment_id: shipment.id, "поставка": shipment.shipment_number, "статус поставки": shipmentStatusLabel[shipment.status] ?? shipment.status, "заказ": code, "машина": truck, "позиций": part.length,
        ...Object.fromEntries([...quantities].map(([uom, value]) => [`количество, ${UNIT[uom] ?? "ед."}`, value])),
        ...Object.fromEntries([...amountsByCurrency(part, shipment.currency)].map(([code2, value]) => [`сумма закупки${code2 ? `, ${code2}` : ""}`, Math.round(value * 100) / 100])),
        "позиций без цены": part.filter(line => line.price === null).length || null,
      };
    };
    const note = unnamed ? { "ещё позиций без номера заказа (в сумму не вошли)": unnamed } : {};
    if (!lines.length) return [{ ...row("—", order, []), ...note }];
    const trucks = [...new Set(lines.map(line => line.truck))].sort((a, b) => (a ?? 1e9) - (b ?? 1e9));
    const orders = [...new Set(lines.map(line => line.order))].sort((a, b) => (a === null ? 1e9 : codes.indexOf(a)) - (b === null ? 1e9 : codes.indexOf(b)));
    const truckName = (truck: number | null) => truck === null ? "не указана" : `№${truck}`, orderName = (code: string | null) => code ?? "не указан";
    const whole = orders.length === 1 ? orderName(orders[0]) : "все заказы";
    return [
      { ...row(trucks.length === 1 ? truckName(trucks[0]) : "все машины", whole, lines), ...note },
      ...(trucks.length > 1 ? trucks.map(truck => row(truckName(truck), whole, lines.filter(line => line.truck === truck))) : []),
      ...(orders.length > 1 ? orders.map(code => row(trucks.length === 1 ? truckName(trucks[0]) : "все машины", orderName(code), lines.filter(line => line.order === code))) : []),
      ...(orders.length > 1 && trucks.length > 1 ? trucks.flatMap(truck => orders.map(code => ({ truck, code, part: lines.filter(line => line.truck === truck && line.order === code) })))
        .filter(item => item.part.length).map(item => row(truckName(item.truck), orderName(item.code), item.part)) : []),
    ];
  });
  return { ...(rows.length && goods.cancelled.length ? { "отменённые поставки с этим кодом не учтены": goods.cancelled.join(", ") } : {}), "суммы": rows };
}
