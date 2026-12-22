import { isUuid } from "./rules.ts";

/** Where an action on a document returns: the document open over its shipment, or its own card. Built from ids only —
 *  an address in the form is never followed. */
export function documentReturn(form: FormData, documentId: string): string {
  const shipment = form.get("return_shipment");
  return typeof shipment === "string" && isUuid(shipment) ? `/shipments/${shipment}?tab=documents&doc=${documentId}` : `/documents/${documentId}`;
}
