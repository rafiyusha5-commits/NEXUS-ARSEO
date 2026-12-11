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
