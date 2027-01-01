import assert from "node:assert/strict";
import { test } from "node:test";
import { isOwnCompany, readFreightPayee } from "../../src/lib/document-extraction/freight-payee.ts";
import { cleanFieldValue, detectShipmentSourceKind, extractShipmentFields, sanitizeConfirmedSourceData } from "../../src/lib/document-extraction/rules.ts";
import { reviewDefinitions } from "../../src/lib/document-extraction/review-definitions.ts";

// Synthetic orders only: the layouts are real, the companies, people and numbers are made up.
const forwarder = `
«Тест Форвард» ЖШС,
БСН 000000000000,
ТОО «Тест Форвард»,
БИН 000000000000,
ЗАЯВКА/ORDER
No TST-1
Приложение к Договору на транспортно-экспедиторское
обслуживание No  от
ДАТА / DATE: 01/02/2099
Заказчик
Customer
ТОО «ARSEO»
Ответственное лицо
Responsible person
Тестов Тест
Экспедитор
Forwarder
ТОО «Тест Форвард»
Ответственное лицо
Responsible person
Проверкина Проверка
Условия поставки
Terms of delivery
(INCOTERMS 2010)
EXW Testville
Стоимость груза / Cargo value
Согласно invoice
Температурный режим
+4...+6 °C
Условия оплаты
Payment terms
Постоплата
Экспедитор / Forwarder  Заказчик / Customer
Генеральный Директор:
`;

test("an order to a forwarder names whom ARSEO pays", () => {
  for (const hintedKind of ["other", "transport_order"]) {
    const { data, evidence } = extractShipmentFields(forwarder, { hintedKind });
    assert.equal(data.freight_payee, "ТОО «Тест Форвард»", hintedKind);
    assert.equal(data.carrier_name, undefined, "whose truck it is, the order does not say");
    assert.deepEqual([data.incoterms, data.payment_terms], [undefined, undefined], "the English label under the Russian one is not the value");
    assert.equal(data.temperature_setpoint, "+4...+6 °C");
    assert.equal(evidence.freight_payee.label, "Кому платим за перевозку");
  }
  assert.equal(extractShipmentFields(forwarder, { hintedKind: "invoice" }).data.freight_payee, undefined, "only a transport order says it");
});

test("an order is known by its heading, though it names the invoice of the cargo", () => {
  assert.equal(detectShipmentSourceKind(forwarder), "transport_order");
  assert.equal(detectShipmentSourceKind("Приложение № 1\nк Договору на транспортное обслуживание перевозок грузов № 1\nЗаявка TST-2"), "transport_order");
  assert.equal(detectShipmentSourceKind("Invoice № 12\nTerms: by order"), "invoice");
  assert.equal(detectShipmentSourceKind("Договор на транспортно-экспедиторское обслуживание № 5. Заявка подаётся письменно"), "other", "the contract itself is not an order");
});

test("the partner is found in the usual layouts of an order", () => {
  for (const [text, expected, why] of [
    ["Договор-заявка\nЗаказчик Перевозчик\nТОО «ARSEO» ТОО «Тест Карго»", "ТОО «Тест Карго»", "two columns"],
    ["изменения считаются недействительными. Перевозчик:\n\nТОО «Тест Ложистик (Тест Логистик\nАдрес: г. Тестоград\nЗаказчик:\n\"ТОО \"ARSEO\"", "ТОО «Тест Ложистик»", "a scan: a heading at the end of a clause, a name cut by the line"],
    ["Перевозчик: ТОО Тест Транс, БИН 000000000000\nЗаказчик: ТОО «ARSEO»", "ТОО Тест Транс", "one line with requisites"],
    ["Заказчик\nТОО «ARSEO»\nПеревозчик\nИП TEST AUTO\nАдрес", "ИП TEST AUTO", "no quotes"],
    ["Carrier: Test Trans Sp. z o.o., Testville\nCustomer: ARSEO LLP", "Test Trans Sp. z o.o.", "a foreign carrier"],
    ["Экспедитор / Forwarder:\n«Test Forwarding» LLP\nПеревозчик: UAB \"Test Vez\"", "«Test Forwarding» LLP", "the forwarder is paid, not the carrier it hired"],
    ["ТОО «Тест Экспресс», именуемое в дальнейшем «Экспедитор», в лице директора, и ТОО «ARSEO», именуемое в дальнейшем «Заказчик»", "ТОО «Тест Экспресс»", "a preamble"],
  ]) assert.equal(readFreightPayee(text), expected, why);
});

test("without a certain name nothing is proposed", () => {
  for (const text of [
    "Экспедитор\nТОО «ARSEO»\nЗаказчик\nТОО «Тест»",
    "Перевозчик обязан подать автомобиль к складу ТОО «Чужой Склад» вовремя",
    "Экспедитор / Forwarder  Заказчик / Customer\nГенеральный Директор:\nТестов Т.Т.",
    "Грузополучатель: ТОО «Тест»", "",
  ]) assert.equal(readFreightPayee(text), null, text);
  assert.ok(isOwnCompany("ТОО «ARSEO»") && isOwnCompany("АРСЕО") && !isOwnCompany("ТОО «Арсеон»"));
  for (const heading of ["ТОО «ARSEO»", "Заказчик", "1."]) assert.equal(cleanFieldValue("freight_payee", heading), "", heading);
});

test("the employee confirms it with the other requisites of the order", () => {
  assert.equal(reviewDefinitions({ source_kind: "transport_order", extracted_data: {}, confirmed_data: {} })[0].key, "freight_payee", "asked for first, even when it was not read");
  assert.ok(!reviewDefinitions({ source_kind: "waybill", extracted_data: {}, confirmed_data: {} }).some(field => field.key === "freight_payee"));
  assert.deepEqual(sanitizeConfirmedSourceData({ freight_payee: "  ТОО  «Тест» " }), { freight_payee: "ТОО «Тест»" });
});
