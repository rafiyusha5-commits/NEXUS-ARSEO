import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { classifyDocumentText, suggestDocumentType, suggestTransportNumber } from "../../src/lib/google/document-classify.ts";

const code = (path: string) => suggestDocumentType(path, path.split(" / ").at(-1)!)?.code ?? null;

describe("suggested document type of a Drive file", () => {
  it("reads the type from the file name", () => {
    assert.equal(code("Перевозка / Договор-заявка №12.pdf"), "transport_order");
    assert.equal(code("Перевозка / CMR AB-50.pdf"), "cmr");
    assert.equal(code("Закуп / Invoice 2026-118.pdf"), "invoice");
    assert.equal(code("Закуп / Проформа.pdf"), "invoice");
    assert.equal(code("Закуп / Packing list.xlsx"), "packing_list");
    assert.equal(code("Закуп / Спецификация 3.pdf"), "specification");
    assert.equal(code("Растаможка / ДТ 10228010.pdf"), "customs_declaration");
    for (const name of ["Экспортная декларация (пример).pdf", "Export declaration 7.pdf", "Транзитная декларация (пример).pdf", "ДТС 01ABC.pdf", "Декларация таможенной стоимости.pdf"])
      assert.equal(code(`Растаможка / Результат растаможки / ${name}`), "customs_document", `${name}: not the import declaration the rate is taken by`);
    assert.equal(code("Растаможка / Декларация на товары, экспорт в КЗ.pdf"), "customs_declaration");
    assert.equal(code("Закуп / Сертификат соответствия.pdf"), "certificate");
    assert.equal(code("Закуп / Декларация о соответствии ЕАЭС.pdf"), "conformity_declaration");
    assert.equal(code("Закуп / Сертификат ЕАЭС.pdf"), "certificate");
    assert.equal(code("Контракт поставки.pdf"), "supplier_contract");
    assert.equal(code("Гарантийное письмо.docx"), "guarantee_letter");
    assert.equal(code("СНТ_45.pdf"), "snt");
    assert.equal(code("1 машина ЗАКУП / Приёмка на складе 31.01.30.jpeg"), "warehouse_receipt");
    assert.equal(code("Склад / Приход AB-50.jpg"), "warehouse_receipt");
    assert.equal(code("Склад / Акт приёмки-передачи.pdf"), null, "an act of acceptance is not the warehouse's sheet");
    assert.equal(code("Склад / Расходы и доходы.pdf"), null);
  });

  it("uses the subfolder when the name says nothing", () => {
    assert.equal(code("Растаможка / Результат растаможки / скан 001.pdf"), "customs_declaration");
    assert.equal(code("Растаможка / ЧЗ / 4600000000001.csv"), "marking_codes_file");
    assert.equal(code("Стикеры / товар 1.pdf"), "sticker_layout");
    assert.equal(code("2 машина ЗАКУП / Перевозка / Заявка Тест Тестоград (машина 01.02).pdf"), "transport_order");
    assert.equal(code("Перевозка / Тест заявка к договору.pdf"), "transport_order");
    assert.equal(code("Закуп / Заявка на товар.pdf"), null, "an order of goods is not a transport order");
  });

  it("takes «ДС» for a declaration of conformity, also in the «Стикеры» folder", () => {
    assert.equal(code("Стикеры / ДС конфеты (2).pdf"), "conformity_declaration");
    assert.equal(code("Стикеры / ДС_батончики.docx"), "conformity_declaration");
    assert.equal(code("Закуп / ДС-шоколад.pdf"), "conformity_declaration");
    assert.equal(code("Стикеры / Sticker 4000 ДСП.docx"), "sticker_layout");
  });

  it("suggests nothing it cannot tell", () => {
    assert.equal(code("Закуп / скан 001.pdf"), null);
    assert.equal(code("Перевозка / фото.jpg"), null);
    assert.equal(code("Растаможка / письмо брокера.pdf"), null);
  });

  it("does not take a part of a word for a short code", () => {
    assert.equal(code("Закуп / Детские сладости.pdf"), null);
    assert.equal(code("Закуп / Смраморный.pdf"), null);
  });
});

describe("truck of a Drive file by its folder (owner decision 09.12.2026)", () => {
  it("reads the truck number from the folder names", () => {
    assert.equal(suggestTransportNumber("1 машина ЗАКУП / скан.pdf"), 1);
    assert.equal(suggestTransportNumber("2 машина ЗАКУП / Перевозка / счёт.pdf"), 2);
    assert.equal(suggestTransportNumber("Машина 3 / CMR.pdf"), 3);
    assert.equal(suggestTransportNumber("Закуп / 2-я машина / инвойс.pdf"), 2);
    assert.equal(suggestTransportNumber("Truck 4 / invoice.pdf"), 4);
    assert.equal(suggestTransportNumber("Авто №5 / CMR.pdf"), 5);
  });
  it("finds no truck where the folders do not name one", () => {
    assert.equal(suggestTransportNumber("Закуп / Перевозка / счёт.pdf"), null);
    assert.equal(suggestTransportNumber("AB-50 гендеры 2027 / Продажа / заказ.pdf"), null);
    assert.equal(suggestTransportNumber("1 машина.pdf"), null, "a file name is not a folder");
  });
});

describe("kind of a document by its content (owner decision 09.12.2026)", () => {
  const kind = (text: string) => classifyDocumentText(text)?.code ?? null;
  it("takes the title, not the documents a page mentions further down", () => {
    assert.equal(kind("CMR\nINTERNATIONAL CONSIGNMENT NOTE\n1 Sender ... 5 Documents attached: Invoice 118, Packing list"), "cmr");
    assert.equal(kind("COMMERCIAL INVOICE No 118\nSeller ... Transport: CMR 445, truck AB 123"), "invoice");
    assert.equal(kind("PACKING LIST\nInvoice No 118 dated 01.12.2026\nPallets 33"), "packing_list");
    assert.equal(kind("Договор-заявка на перевозку груза № 12\nСчёт выставляется после выгрузки"), "transport_order");
    assert.equal(kind("ЗАЯВКА/ORDER\nПриложение к Договору на транспортно-экспедиторское обслуживание\nСтоимость груза согласно инвойсу"), "transport_order");
    assert.equal(kind("Международная товарно-транспортная накладная"), "cmr");
    assert.equal(kind("Товарно-транспортная накладная № 5"), "ttn");
    assert.equal(kind("Декларация на товары"), "customs_declaration");
    assert.equal(kind("Lasku / Faktura 7781"), "invoice");
  });
  it("suggests nothing when the page does not say", () => {
    assert.equal(kind("Lorem ipsum 12 345"), null);
    assert.equal(kind(""), null);
  });
});
