import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { SALE_DOCUMENT_TYPE_CODES, saleDocumentTitle, saleDocumentTypes } from "../../src/lib/sales/sale-documents.ts";
import { LINK_ENTITY_TYPES } from "../../src/lib/documents/rules.ts";
import { linkEntityLabel } from "../../src/lib/documents/labels.ts";

describe("files of a customer order", () => {
  it("offers the agreed kinds in the agreed order and skips the missing ones", () => {
    const types = [{ id: "3", code: "other", name_ru: "Прочий документ" }, { id: "1", code: "esf", name_ru: "ЭСФ" }, { id: "2", code: "waybill", name_ru: "Накладная" }, { id: "9", code: "invoice", name_ru: "Инвойс" }];
    assert.deepEqual(saleDocumentTypes(types).map(type => type.code), ["waybill", "esf", "other"]);
    assert.equal(SALE_DOCUMENT_TYPE_CODES.at(-1), "other");
  });
  it("names the file by kind and number, else by kind and file name, with the order number", () => {
    assert.equal(saleDocumentTitle("Накладная", " 947 ", "scan.pdf", "SO-2026-000001"), "Накладная 947 · заказ SO-2026-000001");
    assert.equal(saleDocumentTitle("ЭСФ", "", "C:\\scans\\esf  march.final.pdf", "SO-1"), "ЭСФ · esf march.final · заказ SO-1");
    assert.equal(saleDocumentTitle("Акт", null, "x".repeat(400), "SO-1").length, 300);
  });
  it("a document may be linked to an order", () => {
    assert.ok((LINK_ENTITY_TYPES as readonly string[]).includes("sale"));
    assert.equal(linkEntityLabel.sale, "Заказ покупателя");
  });
  it("the database accepts the link and the new kinds", () => {
    const sql = readFileSync(new URL("../../supabase/migrations/202612090100_sale_documents.sql", import.meta.url), "utf8");
    assert.match(sql, /'customer_return', 'sale'\s*\)\);/);
    assert.match(sql, /when 'sale' then\s+select exists \(select 1 from public\.sales where id = new\.entity_id\)/);
    for (const code of ["esf", "payment_invoice", "act"]) assert.ok(sql.includes(`('${code}',`), code);
  });
});
