import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { inferDocumentTypeId, titleFromFileName } from "../../src/lib/documents/bulk.ts";

const types = [
  { id: "invoice-id", code: "invoice", name: "Инвойс" },
  { id: "order-id", code: "transport_order", name: "Договор-заявка" },
  { id: "driver-id", code: "driver_document", name: "Документ водителя" },
  { id: "vehicle-id", code: "vehicle_document", name: "Документ автомобиля" },
  { id: "receipt-id", code: "warehouse_receipt", name: "Лист приёмки" },
  { id: "other-id", code: "other", name: "Прочий документ" },
];

describe("bulk document upload helpers", () => {
  it("suggests common source types from file names", () => {
    assert.equal(inferDocumentTypeId("Invoice 458.pdf", types), "invoice-id");
    assert.equal(inferDocumentTypeId("Договор-заявка Carrier.docx", types), "order-id");
    assert.equal(inferDocumentTypeId("Удостоверение водителя.jpg", types), "driver-id");
    assert.equal(inferDocumentTypeId("Техпаспорт прицепа.pdf", types), "vehicle-id");
    assert.equal(inferDocumentTypeId("Приёмка на складе 31.01.30.jpeg", types), "receipt-id");
    assert.equal(inferDocumentTypeId("Приход_1.jpg", types), "receipt-id");
    assert.equal(inferDocumentTypeId("Акт приёмки.pdf", types), "other-id", "an act of acceptance is another document");
  });

  it("accepts an unknown file as another source for content recognition", () => {
    assert.equal(inferDocumentTypeId("прочее.pdf", types), "other-id");
  });

  it("uses a clean file name as the default title", () => {
    assert.equal(titleFromFileName("Договор_заявка_№ 41.1.pdf"), "Договор заявка № 41.1");
  });
});
