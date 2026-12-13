import assert from "node:assert/strict";
import { test } from "node:test";
import { cardValues, parseCardAmount, parseCardDate, readCardFields } from "../../src/lib/document-extraction/card-fields.ts";

// Synthetic texts only: no real suppliers, numbers or amounts.

test("parseCardDate reads the printed shapes of a date", () => {
  assert.equal(parseCardDate("01.12.2026"), "2026-12-01");
  assert.equal(parseCardDate("2026-12-01"), "2026-12-01");
  assert.equal(parseCardDate("1/12/26"), "2026-12-01");
  assert.equal(parseCardDate("12/13/2026"), "2026-12-13");
  assert.equal(parseCardDate("1 декабря 2026"), "2026-12-01");
  assert.equal(parseCardDate("1. Dezember 2026"), "2026-12-01");
  assert.equal(parseCardDate("Dec 1, 2026"), "2026-12-01");
  assert.equal(parseCardDate("31.02.2026"), null);
  assert.equal(parseCardDate("01.12.1990"), null);
  assert.equal(parseCardDate("A-125"), null);
});

test("parseCardAmount tells decimal marks from thousands", () => {
  assert.equal(parseCardAmount("1.234,56"), "1234.56");
  assert.equal(parseCardAmount("1,234.56"), "1234.56");
  assert.equal(parseCardAmount("1 234,5"), "1234.5");
  assert.equal(parseCardAmount("1'234.50"), "1234.5");
  assert.equal(parseCardAmount("12,500"), "12500");
  assert.equal(parseCardAmount("1.234"), "1234");
  assert.equal(parseCardAmount("1.234.567"), "1234567");
  assert.equal(parseCardAmount("99,9"), "99.9");
  assert.equal(parseCardAmount("1500"), "1500");
  assert.equal(parseCardAmount("0"), null);
  assert.equal(parseCardAmount("abc"), null);
});

test("an English invoice gives number, date, total and language", () => {
  const text = `TEST TRADING GMBH
COMMERCIAL INVOICE No. TI-2026/041
Invoice date: 03.11.2026
Delivery date: 20.11.2026
Order No. PO-77
Description of goods Qty Price
Test goods 10 100,00
Subtotal EUR 1.000,00
Freight EUR 150,00
Total amount EUR 1.150,00`;
  const fields = readCardFields(text, "invoice");
  assert.deepEqual(fields.document_number, { value: "TI-2026/041", confidence: 0.8 });
  assert.deepEqual(fields.document_date, { value: "2026-11-03", confidence: 0.8 });
  assert.deepEqual(fields.amount, { value: "1150", currency: "EUR", confidence: 0.6 });
  assert.equal(fields.language?.value, "en");
  assert.equal(fields.valid_until, undefined);
});

test("a German invoice: Rechnung Nr. and Datum", () => {
  const text = `Muster Lebensmittel GmbH, Teststraße 1
Rechnung Nr. R-5512
Datum: 7. Oktober 2026
Lieferschein Nr. LS-90
Gesamtbetrag 2.400,00 €`;
  const fields = readCardFields(text, "invoice");
  assert.equal(fields.document_number?.value, "R-5512");
  assert.equal(fields.document_date?.value, "2026-10-07");
  assert.deepEqual(fields.amount, { value: "2400", currency: "EUR", confidence: 0.6 });
});

test("a Russian CMR: number after the title, date next to it, language", () => {
  const text = `Международная товарно-транспортная накладная
CMR № 004512 от 15.11.2026
Отправитель: ТЕСТ ООО, грузополучатель ТОО ПРИМЕР
Место погрузки, дата погрузки 14.11.2026, вес брутто 1200 кг`;
  const fields = readCardFields(text, "waybill");
  assert.equal(fields.document_number?.value, "004512");
  assert.equal(fields.document_date?.value, "2026-11-15");
  assert.equal(fields.language?.value, "ru");
  assert.equal(fields.amount, undefined, "no amount outside invoices");
});

test("a certificate gives its validity, a best-before date does not", () => {
  const cert = readCardFields(`Certificate No. C-31
Date of issue: 2026-01-10
Valid until: 2027-01-09
This certificate confirms the goods and the quality of the products of the test producer.`, "other");
  assert.equal(cert.document_number?.value, "C-31");
  assert.equal(cert.document_date?.value, "2026-01-10");
  assert.equal(cert.valid_until?.value, "2027-01-09");
  const label = readCardFields("Спецификация № 3 от 01.12.2026\nПеченье тестовое, годен до 01.06.2027", "specification");
  assert.equal(label.valid_until, undefined);
  assert.equal(label.document_number?.value, "3");
});

test("words without digits are not a number, a date is not a number", () => {
  const fields = readCardFields("INVOICE TO: TEST LTD\nInvoice No: 01.12.2026\nDate 02.12.2026", "invoice");
  assert.equal(fields.document_number, undefined);
  assert.equal(fields.document_date?.value, "2026-12-02");
});

test("cardValues prefers the specific fields of the recognition", () => {
  const data = {
    invoice_number: "INV-9", invoice_date: "05.12.2026",
    document_card: { document_number: { value: "X-1", confidence: 0.6 }, amount: { value: "10", currency: "USD", confidence: 0.6 }, bad: 1 },
  };
  assert.deepEqual(cardValues(data, "invoice"), {
    document_number: { value: "INV-9", confidence: 0.85 },
    amount: { value: "10", currency: "USD", confidence: 0.6 },
    document_date: { value: "2026-12-05", confidence: 0.85 },
  });
  assert.deepEqual(cardValues(null, "invoice"), {});
  assert.deepEqual(cardValues({ cmr_number: "no digits" }, "cmr"), {});
});
