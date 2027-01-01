// What the cards of «Расходы и себестоимость» show beside the numbers (owner decision 23.12.2026): the products an expense
// will be spread over, the customs declaration of a shipment and the last approved cost of its products. Read only when
// the card is open. RLS decides what the viewer sees; a failed read hides the hint, not the card.
import type { SupabaseClient } from "@supabase/supabase-js";
import { selectAll } from "../supabase/select-all.ts";
import type { SpreadItem } from "./spread.ts";

type One<T> = T | T[] | null;
const one = <T,>(value: One<T> | undefined) => (Array.isArray(value) ? value[0] : value ?? undefined);
type Size = { uom: string; gross_weight_kg: number | string | null; volume_m3: number | string | null; length_cm: number | string | null; width_cm: number | string | null; height_cm: number | string | null };
type ItemRow = { id: string; uom: string; ordered_quantity: number | string | null; confirmed_quantity: number | string | null; shipped_quantity: number | string | null; received_quantity: number | string | null;
  product: One<{ internal_sku: string; name: unknown; product_packaging: Size[] | null }> };

export function productName(product: { internal_sku: string; name: unknown } | undefined): string {
  const name = product?.name as Record<string, unknown> | null | undefined;
  return String((name && typeof name === "object" ? name.ru : null) ?? product?.internal_sku ?? "—");
}
const number = (value: number | string | null | undefined) => value === null || value === undefined ? null : Number(value);

/** The products of a shipment with what allocate_expense divides by; null — the viewer may not see them. */
export async function loadSpreadItems(supabase: SupabaseClient, shipmentId: string): Promise<SpreadItem[] | null> {
  const [items, prices] = await Promise.all([
    selectAll((from, to) => supabase.from("shipment_items").select("id,uom,ordered_quantity,confirmed_quantity,shipped_quantity,received_quantity,product:products(internal_sku,name,product_packaging(uom,gross_weight_kg,volume_m3,length_cm,width_cm,height_cm))")
      .eq("shipment_id", shipmentId).order("id").range(from, to).returns<ItemRow[]>()),
    supabase.rpc("my_shipment_item_purchase_prices", { p_shipment_id: shipmentId }),
  ]);
  // Without the right to see products the rows come without them: a missing weight would be a wrong hint.
  if (items.error || prices.error || (items.data ?? []).some(row => !one(row.product))) return null;
  const priceOf = new Map(((prices.data ?? []) as { item_id: string; unit_price: number | string | null }[]).map(row => [row.item_id, number(row.unit_price)]));
  return (items.data ?? []).map(row => {
    const product = one(row.product), size = product?.product_packaging?.find(item => item.uom === row.uom);
    const sides = [size?.length_cm, size?.width_cm, size?.height_cm].map(number);
    return { id: row.id, sku: product?.internal_sku ?? "—", name: productName(product), quantity: number(row.received_quantity ?? row.shipped_quantity ?? row.confirmed_quantity ?? row.ordered_quantity) ?? 0,
      weight: number(size?.gross_weight_kg), volume: number(size?.volume_m3) ?? (sides.every(side => side !== null) ? sides.reduce<number>((all, side) => all * side!, 1) / 1_000_000 : null), price: priceOf.get(row.id) ?? null };
  });
}

export type Declaration = { id: string; title: string; number: string | null; /** null — the calculation cannot take the rate by it. */ date: string | null; file: { id: string; name: string; mimeType: string } | null };
type DeclarationRow = { document: One<{ id: string; title: string; document_number: string | null; document_date: string | null; status: string; archived_at: string | null; original_filename: string | null; mime_type: string | null;
  versions: { id: string; is_current: boolean }[] | null }> };

/** Customs declarations of a shipment and of its vehicles, as the calculation sees them (202701010300): any that is not
 *  rejected; the latest first, those without a date last. */
export async function loadDeclarations(supabase: SupabaseClient, shipmentId: string): Promise<Declaration[]> {
  const { data: vehicles } = await supabase.from("shipment_transports").select("id").eq("shipment_id", shipmentId);
  const { data } = await supabase.from("document_links").select("document:documents!inner(id,title,document_number,document_date,status,archived_at,original_filename,mime_type,type:document_types!inner(code),versions:document_versions!document_versions_document_id_fkey(id,is_current))")
    .is("removed_at", null).in("entity_type", ["shipment", "shipment_transport"]).in("entity_id", [shipmentId, ...(vehicles ?? []).map(vehicle => vehicle.id as string)]).eq("document.type.code", "customs_declaration").returns<DeclarationRow[]>();
  const found = new Map<string, Declaration>();
  for (const { document } of data ?? []) {
    const row = one(document);
    if (!row || row.archived_at || row.status === "rejected") continue;
    const version = row.versions?.find(item => item.is_current);
    found.set(row.id, { id: row.id, title: row.title, number: row.document_number, date: row.document_date,
      file: version ? { id: version.id, name: row.original_filename ?? "файл", mimeType: row.mime_type ?? "" } : null });
  }
  return [...found.values()].sort((a, b) => (b.date ?? "").localeCompare(a.date ?? ""));
}

type PreviousRow = { product_id: string; unit_landed_cost: number | string; calculation: One<{ calculated_at: string; currency: One<{ code: string }> }> };

/** The last approved cost of a unit of each product in other shipments, before `at` and within about a year, in the same
 *  currency: what the new one is compared with. */
export async function loadPreviousCosts(supabase: SupabaseClient, { shipmentId, products, currency, at }: { shipmentId: string; products: readonly string[]; currency: string; at: string }): Promise<Map<string, number>> {
  const ids = [...new Set(products)], parts = Array.from({ length: Math.ceil(ids.length / 100) }, (_, index) => ids.slice(index * 100, index * 100 + 100));
  const since = new Date(Date.parse(at) - 400 * 86_400_000).toISOString();
  const read = await Promise.all(parts.map(part => selectAll((from, to) => supabase.from("cost_calculation_items").select("product_id,unit_landed_cost,calculation:cost_calculations!inner(shipment_id,status,calculated_at,currency:currencies(code))")
    .in("product_id", part).eq("calculation.status", "approved").neq("calculation.shipment_id", shipmentId).lt("calculation.calculated_at", at).gte("calculation.calculated_at", since).order("id").range(from, to).returns<PreviousRow[]>())));
  const last = new Map<string, { at: string; unit: number }>();
  for (const row of read.flatMap(result => result.data ?? [])) {
    const calculation = one(row.calculation);
    if (!calculation || one(calculation.currency)?.code !== currency) continue;
    const known = last.get(row.product_id);
    if (!known || Date.parse(calculation.calculated_at) > Date.parse(known.at)) last.set(row.product_id, { at: calculation.calculated_at, unit: Number(row.unit_landed_cost) });
  }
  return new Map([...last].map(([id, value]) => [id, value.unit]));
}
