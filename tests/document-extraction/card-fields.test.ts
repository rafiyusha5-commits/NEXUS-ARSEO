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

test("a transport order gives the freight, not the value of the goods", () => {
  const fields = readCardFields(`Договор-заявка № 77 от 02.12.2026 на перевозку груза
Стоимость груза: 48 000 EUR
Стоимость перевозки: 2 600 EUR, оплата в течение 10 банковских дней после выгрузки
Отгрузка 05.12.2026, водитель и номер машины будут указаны дополнительно`, "transport_order");
  assert.deepEqual(fields.amount, { value: "2600", currency: "EUR", confidence: 0.5, rule: "freight" });
  assert.equal(fields.document_number?.value, "77");
});

test("a payment invoice gives the largest payable line, a payment date is not an amount", () => {
  const fields = readCardFields(`Счёт на оплату № 15 от 03.12.2026
Услуги таможенного представителя, 1 шт, 90 000,00
Итого: 100 000,00
В том числе НДС: 10 714,29
Всего к оплате: 112 000,00 тенге
Итого к оплате до 25.12.2026`, "other");
  assert.deepEqual(fields.amount, { value: "112000", currency: "KZT", confidence: 0.5, rule: "payable" });
  assert.equal(readCardFields("Акт выполненных работ\nИтого 5 000 тг без НДС, отгрузка не требуется\nСпасибо за сотрудничество с нами всегда", "other").amount?.currency, "KZT");
  assert.equal(readCardFields("Отгрузка товара по договору\nИтого 12 мест, вес 1 200 кг, отправитель тестовый склад", "other").amount, undefined,
    "no currency, no amount («тг» inside «отгрузка» is not tenge)");
});

test("cardValues keeps an amount read outside invoices only for payment document types", () => {
  const data = { document_card: { amount: { value: "2600", currency: "EUR", confidence: 0.5, rule: "freight" } } };
  assert.equal(cardValues(data, "transport_order").amount?.value, "2600");
  assert.equal(cardValues(data, "payment_invoice").amount?.value, "2600");
  assert.equal(cardValues(data, "act").amount?.value, "2600");
  assert.equal(cardValues(data, "certificate").amount, undefined);
  assert.equal(cardValues({ document_card: { amount: { value: "10", currency: "USD", confidence: 0.6 } } }, "proforma").amount?.value, "10", "invoice amounts as before");
});

test("the card of a customs declaration gets the number and the date of its form, for the rate of the purchase", () => {
  const form = (kind: string, number = "50123/041126/0000123") => ({ customs_record: { kind, fields: [
    { label: "Номер декларации", value: number }, { label: "Дата регистрации (из номера ДТ)", value: "2026-11-04" }, { label: "Курс валюты (гр. 23)", value: "550,25" }] } });
  assert.deepEqual(cardValues(form("declaration"), "customs_declaration"), {
    document_number: { value: "50123/041126/0000123", confidence: 0.95 }, document_date: { value: "2026-11-04", confidence: 0.95 } });
  assert.deepEqual(cardValues(form("declaration"), "customs_document"), {}, "only a document of this type");
  assert.deepEqual(cardValues(form("transit"), "customs_declaration"), {}, "a transit declaration has another date");
  assert.equal(cardValues(form("declaration", "not a number"), "customs_declaration").document_number, undefined);
  assert.deepEqual(cardValues({ customs_record: { kind: "declaration" } }, "customs_declaration"), {});
});
