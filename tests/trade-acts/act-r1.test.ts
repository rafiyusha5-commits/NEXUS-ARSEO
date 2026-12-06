import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { lineMeaning, parseMoney, readActR1 } from "../../src/lib/trade-acts/act-r1.ts";
import type { PdfTextItem } from "../../src/lib/document-extraction/customs.ts";

// Chains' acts of completed works (form Р-1) read from the positions of their PDF text items (202612061100). The pages
// below copy the layouts the chains really send, with synthetic parties, numbers and amounts.
const at = (x: number, y: number, str: string): PdfTextItem => ({ str, transform: [8, 0, 0, 8, x, y] });
const columns = [40, 118, 203, 280, 355, 394, 434, 482, 539].map((x, index) => at(x, 634, String(index + 1)));

// A chain invoicing itself: the executor, its BIN and address on one row, the number and date one point below the title.
const direct: PdfTextItem[] = [
  at(30, 469, "Заказчик"), at(120, 469, "ТОО \"ПОКУПАТЕЛЬ\""), at(660, 469, "990000000010"),
  at(30, 445, "Исполнитель"), at(120, 445, "ТОО \"СЕТЬ ТЕСТ\",010000, РК, г.Астана, ул. Тестовая 1"), at(660, 445, "990000000027"),
  at(30, 423, "Договор (контракт) "), at(111, 423, "Согл. No7 от 01.02.25 (ТО-5%)"), at(541, 423, "Номер "), at(605, 423, "Дата "),
  at(152, 700, "АКТ ВЫПОЛНЕННЫХ РАБОТ (ОКАЗАННЫХ УСЛУГ)"), at(540, 699, "ЦБ00001234"), at(596, 699, "31.01.2026"),
  ...columns,
  at(40, 626, "1"), at(56, 626, "Ежемесячный бонус от товарооборота"), at(354, 626, "тг"), at(411, 626, "1"),
  at(425, 626, "125 400,00"), at(482, 626, "125 400,00"), at(542, 626, "17 296,55"),
  at(360, 618, "Итого"), at(408, 618, "1"), at(434, 618, "х"), at(482, 618, "125 400,00"), at(539, 618, "17 296,55"),
  at(414, 500, "Дата подписания (принятия) работ (услуг)"), at(599, 500, "31.01.2026"),
];

// An agent invoicing for chains: the executor's name above its label and the BIN in between, a name wrapped over two
// rows (its first words above the numbered row), amounts written "7,250.00".
const agent: PdfTextItem[] = [
  at(30, 743, "Заказчик"), at(135, 743, "ТОО \"ПОКУПАТЕЛЬ\", г. Тест"), at(507, 743, "990000000010"),
  at(87, 726, "Товарищество с ограниченной ответственностью \"Агент Тест\", г. Астана, ул. Тестовая, д. 1, "),
  at(507, 722, "990000000034"), at(30, 718, "Исполнитель"), at(206, 718, "офис 6, тел.: +7 700 000 0000"),
  at(30, 702, "Договор (контракт) "), at(90, 702, "No3-2/07/2025 от 01 июля 2025 года"),
  at(123, 685, "АКТ ВЫПОЛНЕННЫХ РАБОТ (ОКАЗАННЫХ УСЛУГ)"), at(415, 685, "7001"), at(452, 685, "21.04.2026"),
  ...columns,
  at(40, 626, "1"), at(56, 626, "Ретро бонус - февраль, ТОО \"Сеть Альфа\""), at(354, 626, "ус"), at(411, 626, "1"),
  at(425, 626, "1,000.00"), at(482, 626, "1,000.00"), at(542, 626, "137.93"),
  at(56, 587, "Аренда торгового оборудования март, ТОО "),
  at(40, 580, "2"), at(56, 580, "«Сеть Альфа»"), at(354, 580, "ус"), at(411, 580, "1"),
  at(425, 580, "7,250.00"), at(482, 580, "7,250.00"), at(542, 580, "1,000.00"),
  at(360, 526, "Итого"), at(408, 526, "2"), at(434, 526, "х"), at(482, 526, "8,250.00"), at(539, 526, "1,137.93"),
];

describe("act of completed works", () => {
  it("reads amounts both ways the acts write them", () => {
    assert.equal(parseMoney("125 400,00"), 125400);
    assert.equal(parseMoney("7,250.00"), 7250);
    assert.equal(parseMoney("512,40"), 512.4);
    assert.equal(parseMoney("1 250 000,50"), 1250000.5);
    assert.equal(parseMoney("1"), null, "a quantity is not an amount");
    assert.equal(parseMoney("31.01.2026"), null);
  });

  it("reads a chain's own act: executor, number, date, contract, the line and the total", () => {
    const result = readActR1([direct]);
    assert.ok(result.ok, JSON.stringify(result));
    assert.deepEqual(result.act, {
      executorBin: "990000000027", executorName: "ТОО «СЕТЬ ТЕСТ»", number: "ЦБ00001234", date: "2026-01-31",
      contract: "Согл. No7 от 01.02.25 (ТО-5%)",
      lines: [{ no: 1, description: "Ежемесячный бонус от товарооборота", amount: 125400, vat: 17296.55 }],
      total: 125400, vatTotal: 17296.55,
    });
  });

  it("reads an agent's act: the BIN next to the executor's label, a wrapped name joined to its line", () => {
    const result = readActR1([agent]);
    assert.ok(result.ok, JSON.stringify(result));
    assert.equal(result.act.executorBin, "990000000034", "not the customer's BIN");
    assert.equal(result.act.executorName, "ТОО «Агент Тест»");
    assert.equal(result.act.number, "7001");
    assert.deepEqual(result.act.lines, [
      { no: 1, description: "Ретро бонус - февраль, ТОО \"Сеть Альфа\"", amount: 1000, vat: 137.93 },
      { no: 2, description: "Аренда торгового оборудования март, ТОО «Сеть Альфа»", amount: 7250, vat: 1000 },
    ]);
    assert.equal(result.act.total, 8250);
  });

  it("refuses what is not an act or has no table", () => {
    assert.deepEqual(readActR1([[at(10, 10, "Счёт на оплату № 5")]]), { ok: false, error: "Это не акт выполненных работ (форма Р-1)" });
    const noTable = direct.filter(item => !/^\d$/.test(item.str) || item.transform[5] !== 634);
    assert.equal(readActR1([noTable]).ok, false);
  });

  it("suggests the kind, the period and the chain of a line", () => {
    assert.deepEqual(lineMeaning("Ежемесячный бонус от товарооборота", "2026-01-31"),
      { kind: "retro_bonus", periodStart: "2026-01-01", periodEnd: "2026-01-31", chain: null }, "no month: the month of the act");
    assert.deepEqual(lineMeaning("Ретро бонус - февраль, ТОО \"Сеть Альфа\"", "2026-04-21"),
      { kind: "retro_bonus", periodStart: "2026-02-01", periodEnd: "2026-02-28", chain: "Сеть Альфа" });
    assert.deepEqual(lineMeaning("Акционные услуги (за январь-март, ТОО Сеть Бета Kazakhstan)", "2026-04-21"),
      { kind: "promo_bonus", periodStart: "2026-01-01", periodEnd: "2026-03-31", chain: "Сеть Бета Kazakhstan" });
    assert.equal(lineMeaning("Услуги по продвижению товара (проведение акции)", "2026-03-31").kind, "promo_bonus");
    assert.equal(lineMeaning("Ретро-бонус (Услуги по продвижению товара)", "2026-02-28").kind, "retro_bonus");
    assert.equal(lineMeaning("Акция по снижению цены", "2026-03-31").kind, "promo_bonus");
    for (const service of ["Рекламные услуги", "Логистические услуги ecom", "Аренда торгового оборудования март"]) {
      assert.equal(lineMeaning(service, "2026-03-31").kind, "marketing_payment", service);
    }
  });

  it("does not take a month from the chain's name and dates a December line of a January act in the year before", () => {
    assert.deepEqual(lineMeaning("Ретро бонус - январь, ТОО Тест Март", "2026-02-28"),
      { kind: "retro_bonus", periodStart: "2026-01-01", periodEnd: "2026-01-31", chain: "Тест Март" });
    assert.equal(lineMeaning("Ретро бонус - декабрь", "2026-01-15").periodStart, "2025-12-01");
    assert.equal(lineMeaning("Акционные услуги май", "2026-06-10").periodEnd, "2026-05-31");
    assert.equal(lineMeaning("Маркетинговые услуги", "2026-06-10").periodStart, "2026-06-01", "«маркетинговые» is not May");
  });
});
