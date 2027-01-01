import { isReceivingLots } from "../document-extraction/receiving-lots.ts";
import { sumShipmentLoadLines, type ShipmentLoadLine } from "./load-summary.ts";
import { fullCargoGross } from "./pallet-weight.ts";

// What the card of a truck says about its cargo (owner decision 01.01.2027, variant 1). Pure functions.

/** A confirmed reading with its document, as the page of a shipment selects it. */
export type SheetReading = {
  document_version_id: string; shipment_transport_id: string | null; pallets: unknown; receiving_lots: unknown;
  document: SheetDocument | SheetDocument[] | null;
};
type SheetDocument = { archived_at: string | null; status: string; versions: { id: string; is_current: boolean }[] | null };

/** The pallets the warehouse counted: from the confirmed receiving sheets of each truck. Two sheets of one truck with
 *  different numbers may be a correction or two halves of the cargo — the card does not choose between them. */
export function sheetPallets(readings: readonly SheetReading[]): Map<string, number> {
  const counted = new Map<string, Set<number>>();
  for (const reading of readings) {
    const document = Array.isArray(reading.document) ? reading.document[0] : reading.document;
    if (!reading.shipment_transport_id || !isReceivingLots(reading.receiving_lots) || reading.receiving_lots.kind !== "receipt") continue;
    if (!document || document.archived_at || document.status === "rejected" || !document.versions?.some(version => version.is_current && version.id === reading.document_version_id)) continue;
    const pallets = Number(reading.pallets);
    if (!Number.isInteger(pallets) || pallets <= 0) continue;
    counted.set(reading.shipment_transport_id, (counted.get(reading.shipment_transport_id) ?? new Set()).add(pallets));
  }
  return new Map([...counted].flatMap(([truck, numbers]) => numbers.size === 1 ? [[truck, [...numbers][0]] as const] : []));
}

/** The cargo of one truck. Pallets: what the warehouse counted, else what the packaging gives — that may be a fraction,
 *  and then the weight with pallets stays unknown. */
export function truckCargo(lines: readonly ShipmentLoadLine[], counted: number | undefined, tareKg: number | null) {
  const load = sumShipmentLoadLines([...lines]);
  const pallets = counted ?? load.pallets;
  return { items: lines.length, pieces: load.pieces, boxes: load.boxes, boxedKg: load.boxedGrossWeightKg,
    pallets, counted: counted !== undefined, grossKg: fullCargoGross(load.boxedGrossWeightKg, pallets, tareKg) };
}

/** «Кому платим» of each truck, read apart from the rest: null — the database has no such field yet. */
export function withPayees<T extends { id: string }>(trucks: readonly T[], rows: readonly { id: string; freight_payee: string | null }[] | null): (T & { freight_payee?: string | null })[] {
  const payees = new Map(rows?.map(row => [row.id, row.freight_payee]));
  return trucks.map(truck => ({ ...truck, freight_payee: payees.get(truck.id) }));
}
