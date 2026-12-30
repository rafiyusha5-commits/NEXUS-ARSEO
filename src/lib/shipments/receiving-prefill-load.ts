import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { selectAll } from "@/lib/supabase/select-all";
import { prefillReceiving, prefillSources, type PrefillItem, type PrefillReading, type ReceivingPrefill } from "./receiving-prefill";

type Item = { id: string; product_id: string; uom: string; quantity: number; order_code: string | null; sku: string };

/** The receiving form of a truck filled in from its read documents, under the rights of the signed-in employee. Without
 *  access to the documents, or when they cannot be read, the form opens empty as before. */
export async function loadReceivingPrefill(supabase: SupabaseClient, shipmentId: string, transportId: string, items: readonly Item[]): Promise<ReceivingPrefill> {
  const empty: ReceivingPrefill = { sources: [], rows: new Map(), notes: new Map(), general: [] };
  if (!items.length) return empty;
  const [readings, transports, identifiers] = await Promise.all([
    supabase.from("shipment_source_extractions")
      .select("document_id,document_version_id,shipment_transport_id,status,receiving_lots:extracted_data->receiving_lots,document:documents(title,document_date,archived_at,status,versions:document_versions!document_versions_document_id_fkey(id,is_current))")
      .eq("shipment_id", shipmentId).in("status", ["extracted", "needs_review", "confirmed"]).not("extracted_data->receiving_lots", "is", null).limit(200),
    supabase.from("shipment_transports").select("id").eq("shipment_id", shipmentId).neq("status", "cancelled"),
    selectAll((from, to) => supabase.from("product_identifiers").select("id,product_id,value").in("product_id", [...new Set(items.map(item => item.product_id))]).order("id").range(from, to)),
  ]);
  if (readings.error || transports.error || identifiers.error) return empty;
  const prefillItems: PrefillItem[] = items.map(item => ({
    id: item.id, productId: item.product_id, sku: item.sku, quantity: item.quantity, uom: item.uom, orderCode: item.order_code,
    codes: (identifiers.data ?? []).filter(row => row.product_id === item.product_id).map(row => String(row.value)),
  }));
  return prefillReceiving(prefillItems, prefillSources((readings.data ?? []) as unknown as PrefillReading[]), transportId, (transports.data ?? []).map(row => row.id as string));
}
