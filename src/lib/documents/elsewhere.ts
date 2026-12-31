import { linkEntityLabel } from "./labels.ts";

/** What else a document of a shipment belongs to, in words: «другая поставка», «поставщик». Deleting takes it from there
 *  too. The names are shown in the open document; the list of a shipment must not wait for them. */
export function otherPlaceKinds(links: readonly { entity_type: string; entity_id: string }[], shipmentId: string, transportIds: readonly string[]): string[] {
  return [...new Set(links.flatMap(link => {
    if (link.entity_type === "shipment") return link.entity_id === shipmentId ? [] : ["другая поставка"];
    if (link.entity_type === "shipment_transport") return transportIds.includes(link.entity_id) ? [] : ["другая поставка"];
    return [(linkEntityLabel[link.entity_type] ?? "другой раздел").toLocaleLowerCase("ru")];
  }))];
}
