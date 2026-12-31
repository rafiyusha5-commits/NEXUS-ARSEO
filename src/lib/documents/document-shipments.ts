import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { runDocumentCheckAfterRecognition } from "@/lib/document-check/run";
import { refreshLogistAfterChange } from "@/lib/logist/run";

const AT_ONCE = 10;

/** A document left the work or came back: its shipments (linked itself or by a vehicle) are checked again at once.
 *  Returns their ids. A framework contract may stand in many shipments: the rest wait for the daily run. */
export async function recheckShipmentsOfDocument(supabase: SupabaseClient, documentId: string): Promise<string[]> {
  const { data: links } = await supabase.from("document_links").select("entity_type,entity_id")
    .eq("document_id", documentId).in("entity_type", ["shipment", "shipment_transport"]).is("removed_at", null);
  const idsOf = (type: string) => (links ?? []).filter(link => link.entity_type === type).map(link => link.entity_id as string);
  const vehicles = idsOf("shipment_transport");
  const { data: transports } = vehicles.length ? await supabase.from("shipment_transports").select("shipment_id").in("id", vehicles) : { data: [] };
  const shipments = [...new Set([...idsOf("shipment"), ...(transports ?? []).map(row => row.shipment_id as string)])];
  await Promise.all(shipments.slice(0, AT_ONCE).map(async id => {
    await runDocumentCheckAfterRecognition(supabase, id);
    await refreshLogistAfterChange(supabase, id);
  }));
  return shipments;
}
