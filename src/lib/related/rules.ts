// «Связанные документы» (owner decision 09.12.2026): what a customer order and a shipment are linked to, put together
// from the links that already exist in the database. Pure functions; the pages read the rows with the employee's rights.

export type Quantity = { quantity: number; uom: string };

const UNITS: Record<string, string> = { piece: "шт.", box: "кор.", layer: "слой", pallet: "пал.", truck: "маш." };

/** «1 000 шт. + 5 кор.»: quantities in several units are not converted, each unit is shown on its own. */
export function quantityText(quantities: readonly Quantity[]) {
  const sums = new Map<string, number>();
  for (const { quantity, uom } of quantities) sums.set(uom, (sums.get(uom) ?? 0) + Number(quantity));
  if (!sums.size) return "—";
  return [...sums].map(([uom, sum]) => `${sum.toLocaleString("ru-RU", { maximumFractionDigits: 3 })} ${UNITS[uom] ?? uom}`).join(" + ");
}

// ---- Customer order --------------------------------------------------------------------------------------------------

export type SaleSourceLine = {
  reservationId: string;
  status: string;
  quantity: number;
  uom: string;
  product: string;
  batch: { id: string; number: string; expiry: string | null } | null;
  /** null: the batch was received without a shipment (an opening balance, a stock document) or the shipment is hidden. */
  shipment: { id: string; number: string; supplier: string | null } | null;
};

export type SaleSourceGroup = { shipment: SaleSourceLine["shipment"]; lines: SaleSourceLine[] };

/** Active and fulfilled reservations of the order, grouped by the shipment their batch came with. */
export function groupSaleSources(lines: readonly SaleSourceLine[]): SaleSourceGroup[] {
  const groups = new Map<string, SaleSourceGroup>();
  for (const line of lines) {
    if (!["active", "fulfilled"].includes(line.status)) continue;
    const key = line.shipment?.id ?? "";
    const group = groups.get(key) ?? { shipment: line.shipment, lines: [] };
    group.lines.push(line);
    groups.set(key, group);
  }
  // Shipments first in the order of their numbers, the goods without a shipment last.
  return [...groups.values()].sort((a, b) => !a.shipment ? 1 : !b.shipment ? -1 : a.shipment.number.localeCompare(b.shipment.number, "ru"));
}

export type Payment = { id: string; amount: number; currency: string | null };

/** What is left to pay for the order: the order amount less the payments linked to it, in the order currency. */
export function paymentBalance(orderTotal: number, currency: string | null, payments: readonly Payment[]) {
  const own = payments.filter(payment => !currency || !payment.currency || payment.currency === currency);
  const paid = own.reduce((sum, payment) => sum + Number(payment.amount), 0);
  return { paid, left: Math.max(0, Math.round((orderTotal - paid) * 100) / 100), otherCurrency: payments.length - own.length };
}

// ---- Shipment --------------------------------------------------------------------------------------------------------

export type ShipmentReservation = {
  status: string;
  quantity: number;
  uom: string;
  batchId: string;
  /** null: the employee may not see the order (sales.view or the customer is closed to them). */
  sale: { id: string; number: string; status: string; customer: string | null; date: string | null } | null;
};

export type ShipmentSaleRow = {
  sale: NonNullable<ShipmentReservation["sale"]>;
  quantities: Quantity[];
  shipped: boolean;
  batches: number;
};

/** The orders the goods of the shipment went to (fulfilled) or are reserved for (active), one row per order. */
export function groupShipmentSales(reservations: readonly ShipmentReservation[]) {
  const rows = new Map<string, ShipmentSaleRow & { batchIds: Set<string> }>();
  let hidden = 0;
  for (const reservation of reservations) {
    if (!["active", "fulfilled"].includes(reservation.status)) continue;
    if (!reservation.sale) { hidden++; continue; }
    const row = rows.get(reservation.sale.id) ?? { sale: reservation.sale, quantities: [], shipped: false, batches: 0, batchIds: new Set<string>() };
    row.quantities.push({ quantity: Number(reservation.quantity), uom: reservation.uom });
    row.shipped ||= reservation.status === "fulfilled";
    row.batchIds.add(reservation.batchId);
    rows.set(reservation.sale.id, row);
  }
  const list = [...rows.values()].map(({ batchIds, ...row }) => ({ ...row, batches: batchIds.size }))
    // Shipped orders first, the latest on top; then the reserved ones.
    .sort((a, b) => Number(b.shipped) - Number(a.shipped) || (b.sale.date ?? "").localeCompare(a.sale.date ?? "") || a.sale.number.localeCompare(b.sale.number, "ru"));
  return { rows: list, hidden, customers: new Set(list.map(row => row.sale.customer ?? row.sale.id)).size };
}

/** The date an order left the warehouse: the historical date, else the day of shipping, else the planned date. */
export function saleDate(sale: { historical_shipment_date?: string | null; shipped_at?: string | null; planned_shipment_date?: string | null }) {
  if (sale.historical_shipment_date) return sale.historical_shipment_date;
  if (sale.shipped_at) return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Almaty" }).format(new Date(sale.shipped_at));
  return sale.planned_shipment_date ?? null;
}
