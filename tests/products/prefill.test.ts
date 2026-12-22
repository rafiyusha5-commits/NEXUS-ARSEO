import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { productCreatedTarget, productErrorTarget, productPrefill } from "../../src/lib/products/prefill.ts";

const FACTORY = "00000000-0000-4000-8000-00000000000f";
const SHIPMENT = "00000000-0000-4000-8000-0000000000a1";

const form = (values: Record<string, string>) => {
  const data = new FormData();
  for (const [key, value] of Object.entries(values)) data.set(key, value);
  return data;
};

describe("product form prefilled from an invoice line", () => {
  it("fills the line, keeps a known factory and a shipment id only", () => {
    assert.deepEqual(productPrefill({ name_ru: "  Synthetic juice 1 L ", supplier_sku: " SYN-001 ", gtin: "4600-0000-0000-1", manufacturer_id: FACTORY, return_shipment: SHIPMENT }, [FACTORY]), {
      nameRu: "Synthetic juice 1 L", supplierSku: "SYN-001", gtin: "4600000000001", manufacturerId: FACTORY, returnShipment: SHIPMENT,
    });
    const unknown = productPrefill({ manufacturer_id: FACTORY, return_shipment: "/shipments/../admin", gtin: "123" }, []);
    assert.equal(unknown.manufacturerId, "");
    assert.equal(unknown.returnShipment, "");
    assert.equal(unknown.gtin, "");
    assert.equal(productPrefill({}).nameRu, "");
  });

  it("returns to the goods of the shipment after creation, otherwise to the catalog", () => {
    assert.equal(productCreatedTarget(form({ return_shipment: SHIPMENT }), "Создано"), `/shipments/${SHIPMENT}?tab=items&success=${encodeURIComponent("Создано")}#invoice-goods`);
    assert.equal(productCreatedTarget(form({ return_shipment: "https://example.com" }), "Создано"), `/products?success=${encodeURIComponent("Создано")}`);
  });

  it("reopens the filled form on an error", () => {
    const target = productErrorTarget(form({ return_shipment: SHIPMENT, name_ru: "Synthetic juice", supplier_sku: "SYN-001", internal_sku: "X" }), "Ошибка");
    const url = new URL(target, "https://nexus.test");
    assert.equal(url.pathname, "/products");
    assert.equal(url.hash, "#new-product");
    assert.equal(url.searchParams.get("error"), "Ошибка");
    assert.equal(url.searchParams.get("name_ru"), "Synthetic juice");
    assert.equal(url.searchParams.get("supplier_sku"), "SYN-001");
    assert.equal(url.searchParams.get("return_shipment"), SHIPMENT);
    assert.equal(url.searchParams.get("internal_sku"), null);
    assert.equal(productErrorTarget(form({}), "Ошибка"), `/products?error=${encodeURIComponent("Ошибка")}`);
  });
});
