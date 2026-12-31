// Several orders in one shipment (owner decision 09.12.2026, variant 1А): the order codes of the shipment are the parts
// of its project code («AB-50, Cd-12; EF-11»), as private.shipment_order_codes reads them in the database.
import { suggestTransportNumber } from "../google/document-classify.ts";
import { namesOrder, projectCodes } from "./order-workbook.ts";

export function shipmentOrderCodes(projectCode: string | null | undefined): string[] {
  const codes = String(projectCode ?? "").split(/[,;]/).map(part => part.trim()).filter(code => code && code.length <= 40);
  return [...new Set(codes)];
}

/** The order of a «Вн расчеты» by its name («Вн расчеты Cd12-x …» → «Cd-12»); null when none or several match. */
export function workbookOrderCode(name: string, codes: readonly string[]): string | null {
  const found = codes.filter(code => namesOrder(name, projectCodes(code)));
  return found.length === 1 ? found[0] : null;
}

/** The truck of a table from its folder («1 машина ЗАКУП / Вн расчеты …»), among the shipment's active trucks. */
export function workbookTransport<T extends { id: string; sequence_no: number; status: string }>(path: string, transports: readonly T[]): T | null {
  const number = suggestTransportNumber(path);
  return number === null ? null : transports.find(transport => transport.sequence_no === number && transport.status !== "cancelled") ?? null;
}

/** Lines grouped by truck, then by order, in the order of the trucks and of the project code. */
export function linesByTruckAndOrder<T extends { shipment_transport_id: string | null; order_code: string | null }>(
  lines: readonly T[], transports: readonly { id: string; sequence_no: number }[], codes: readonly string[],
): { transportId: string | null; orderCode: string | null; lines: T[] }[] {
  const truckRank = (id: string | null) => id === null ? Number.MAX_SAFE_INTEGER : transports.find(transport => transport.id === id)?.sequence_no ?? Number.MAX_SAFE_INTEGER - 1;
  const orderRank = (code: string | null) => code === null ? Number.MAX_SAFE_INTEGER : codes.indexOf(code) < 0 ? Number.MAX_SAFE_INTEGER - 1 : codes.indexOf(code);
  const groups = new Map<string, { transportId: string | null; orderCode: string | null; lines: T[] }>();
  for (const line of lines) {
    const key = `${line.shipment_transport_id ?? ""}|${line.order_code ?? ""}`;
    const group = groups.get(key) ?? { transportId: line.shipment_transport_id, orderCode: line.order_code, lines: [] };
    group.lines.push(line);
    groups.set(key, group);
  }
  return [...groups.values()].sort((a, b) => truckRank(a.transportId) - truckRank(b.transportId) || orderRank(a.orderCode) - orderRank(b.orderCode)
    || String(a.orderCode).localeCompare(String(b.orderCode)));
}

export const ORDER_TONES = 6;
export type ItemOrder<T> = { code: string | null; place: string; tone: number; openByDefault: boolean; lines: T[] };
export type ItemTruck<T> = { transportId: string | null; place: string; orders: ItemOrder<T>[]; lines: T[] };

/** Lines by truck and, inside a truck, by order, for the folding table of positions. `place` names a block by its place
 *  (truck 1, order 2), never by the order code: the folds remembered on a device hold no data (src/lib/ui/folds.ts).
 *  `tone` is the colour of the order, the same in every truck; 0 is a line without an order. An order of a truck is
 *  folded by default; what still has to be sorted out (no truck, no order) is open. */
export function trucksOfLines<T extends { shipment_transport_id: string | null; order_code: string | null }>(
  lines: readonly T[], transports: readonly { id: string; sequence_no: number }[], codes: readonly string[],
): ItemTruck<T>[] {
  const groups = linesByTruckAndOrder(lines, transports, codes);
  const known = [...new Set([...codes, ...groups.flatMap(group => group.orderCode === null ? [] : [group.orderCode])])];
  const trucks = new Map<string, ItemTruck<T>>();
  for (const group of groups) {
    const number = transports.find(transport => transport.id === group.transportId)?.sequence_no;
    const place = number === undefined ? "truck-none" : `truck-${number}`;
    const truck = trucks.get(place) ?? { transportId: number === undefined ? null : group.transportId, place, orders: [], lines: [] };
    const rank = group.orderCode === null ? -1 : known.indexOf(group.orderCode);
    truck.orders.push({
      code: group.orderCode, place: `${place}.order-${rank < 0 ? "none" : rank + 1}`, tone: rank < 0 ? 0 : rank % ORDER_TONES + 1,
      openByDefault: rank < 0 || number === undefined, lines: group.lines,
    });
    truck.lines.push(...group.lines);
    trucks.set(place, truck);
  }
  return [...trucks.values()];
}
