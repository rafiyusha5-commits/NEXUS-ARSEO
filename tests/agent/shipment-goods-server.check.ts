import assert from "node:assert/strict";
import { createClient } from "@supabase/supabase-js";
import { createSupabaseAgentData } from "../../src/lib/agent/server/supabase-data.ts";

const ID = "11111111-1111-4111-8111-111111111111";
const urls: URL[] = [];
const answers: Record<string, unknown[]> = {
  shipments: [{ id: ID, shipment_number: "IMP-2026-9041", project_code: "AB-12", status: "in_transit", currency: { code: "EUR" } }, { id: "other", shipment_number: "IMP-2026-9042", project_code: "AB-123", status: "draft", currency: null }],
  shipment_items: [{ id: "x", order_code: "AB-12", uom: "piece", ordered_quantity: 3, item_currency: null, transport: { sequence_no: 2 } }, { id: "y", order_code: null, uom: "box", ordered_quantity: 1, item_currency: { code: "USD" }, transport: null }],
  my_shipment_item_purchase_prices: [{ item_id: "x", unit_price: 1.5 }],
};
const fetcher = (async (url: string | URL | Request) => {
  const parsed = new URL(String(url)); urls.push(parsed);
  return Response.json(answers[parsed.pathname.split("/").at(-1)!]);
}) as typeof fetch;
const supabase = createClient("https://demo.supabase.co", "public-demo", { global: { fetch: fetcher }, auth: { persistSession: false, autoRefreshToken: false } });
const source = createSupabaseAgentData(supabase), signal = new AbortController().signal;

const goods = await source.readShipmentGoods!({ query: "AB 12" }, signal);
const filter = urls[0].searchParams.get("or")!;
for (const part of ["shipment_number.ilike.%AB 12%", "project_code.ilike.%AB-12%", "previous_number.ilike.%AB12%"]) assert.ok(filter.includes(part), part);
assert.deepEqual(goods.shipments.map(shipment => shipment.id), [ID], "AB-123 is another order");
assert.deepEqual(goods.shipments[0].lines, [
  { truck: 2, order_code: "AB-12", uom: "piece", quantity: 3, price: 1.5, currency: null },
  { truck: null, order_code: null, uom: "box", quantity: 1, price: null, currency: "USD" },
]);
assert.ok(urls.slice(1).every(url => !url.searchParams.get("select")?.includes("unit_price")), "prices come only from the function that checks the right");
await source.readShipmentGoods!({ shipmentId: ID }, signal);
assert.ok(urls.some(url => url.searchParams.get("id") === `eq.${ID}`));
await assert.rejects(source.readShipmentGoods!({ query: "%" }, signal), "an empty search would read every shipment");

urls.length = 0;
await source.findShipments({ query: "АБ12", limit: 10 }, signal).catch(() => null);
assert.ok(urls[0].searchParams.get("or")!.includes("project_code.ilike.%AB-12%"));
urls.length = 0;
await source.readSystem({ section: "products", userId: ID, query: "AB 12", limit: 10, offset: 0 }, signal).catch(() => null);
assert.ok(!urls.some(url => url.searchParams.get("or")?.includes("AB-12")), "a name or an article is looked for as it is written");
console.log("Shipment goods server checks passed");
