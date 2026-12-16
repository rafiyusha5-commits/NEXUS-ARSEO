// «Завести новый» on an invoice line opens the product form already filled from that line
// and brings the user back to the goods of the shipment after the product is created.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;

export type ProductPrefill = { nameRu: string; supplierSku: string; gtin: string; manufacturerId: string; returnShipment: string };

type Params = { name_ru?: string; supplier_sku?: string; gtin?: string; manufacturer_id?: string; return_shipment?: string };

const clip = (value: unknown, max: number) => (typeof value === "string" ? value.trim().slice(0, max) : "");
const uuid = (value: unknown) => (typeof value === "string" && UUID.test(value.trim()) ? value.trim().toLowerCase() : "");

export function productPrefill(params: Params, manufacturerIds: readonly string[] = []): ProductPrefill {
  const manufacturerId = uuid(params.manufacturer_id);
  const gtin = clip(params.gtin, 40).replace(/\D/gu, "");
  return {
    nameRu: clip(params.name_ru, 300),
    supplierSku: clip(params.supplier_sku, 60),
    gtin: gtin.length >= 8 && gtin.length <= 14 ? gtin : "",
    // An unknown factory would leave the select on an option that does not exist: fall back to «Выберите».
    manufacturerId: manufacturerIds.includes(manufacturerId) ? manufacturerId : "",
    returnShipment: uuid(params.return_shipment),
  };
}

const field = (form: FormData, name: string) => String(form.get(name) ?? "");

export function productCreatedTarget(form: FormData, message: string): string {
  const shipment = uuid(field(form, "return_shipment"));
  if (shipment) return `/shipments/${shipment}?tab=items&success=${encodeURIComponent(message)}#invoice-goods`;
  return `/products?success=${encodeURIComponent(message)}`;
}

// On an error the form opens again with what the user brought from the invoice, so nothing is lost.
export function productErrorTarget(form: FormData, message: string): string {
  const shipment = uuid(field(form, "return_shipment"));
  if (!shipment) return `/products?error=${encodeURIComponent(message)}`;
  const query = new URLSearchParams({ error: message });
  for (const name of ["name_ru", "supplier_sku", "gtin", "manufacturer_id"]) {
    const value = field(form, name).trim();
    if (value) query.set(name, value);
  }
  query.set("return_shipment", shipment);
  return `/products?${query}#new-product`;
}
