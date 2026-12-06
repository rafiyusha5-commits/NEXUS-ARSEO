import assert from "node:assert/strict";
import { describe, it } from "node:test";
import ExcelJS from "exceljs";
import { parseAmount, parseBarcode, readChainReport, type Cell } from "../../src/lib/promo-claims/chain-report.ts";
import { readWorkbookSheets } from "../../src/lib/promo-claims/read-workbook.ts";

// Reading the chains' sales reports of a promotion (202612061000). The layouts below copy the shapes chains really send,
// with synthetic products, barcodes and amounts.

// A 1C report: parameters on top, a group of columns per store and a total group, the supplier's subtotal row (its title
// merged over the name, code and barcode columns), our own calculation added to the right of it, a total row.
const storesReport: Cell[][] = [
  ["Продажи акционного товара"],
  ["Параметры:", "Дата начала: 01.06.2026"],
  ["", "Дата окончания: 30.06.2026"],
  ["Отбор:", "Контрагент Равно \"ПОСТАВЩИК\""],
  ["Контрагент", "", "", "Магазин 1", "", "", "Магазин 2", "", "", "Итого", "", ""],
  ["Номенклатура", "Код", "Штрих-Код", "Старая цена", "Сумма компенсации", "Количество", "Старая цена", "Сумма компенсации", "Количество", "Старая цена", "Сумма компенсации", "Количество"],
  ["ПОСТАВЩИК ТОО", "ПОСТАВЩИК ТОО", "ПОСТАВЩИК ТОО", 1000, 3000, 9, 1000, 1500, 4, 1000, 4500, 13, "наш расчёт", "погрешность"],
  ["ПЕЧЕНЬЕ ТЕСТОВОЕ 150Г", "00000001", "4600000000017", 1000, 2000, 6, 1000, 1000, 3, 1000, 3000, 9, 333, "1%"],
  ["ПАСТА ТЕСТОВАЯ 300Г", "00000002", 4600000000024, 2000, 1000, 3, 2000, 500, 1, 2000, 1500, 4],
  ["Итого", "", "", 1000, 3000, 9, 1000, 1500, 4, 1000, 4500, 13],
];

// A table in English with a GTIN shown in exponent form next to the formatted one, a product with nothing sold, a row
// without a barcode and an unlabelled total at the bottom.
const gtinTable: Cell[][] = [
  ["rebate data vendor", "brand", "gtin", "formattedgtin", "itemname", "purchasingprice(withvat)", "vendor discount%", "sold items", "total compensation"],
  ["ТОО ПОСТАВЩИК", "", "4.6E+12", "04600000000017", "Печенье тестовое 150г", 1000, 0.15, 36, "5,400.0"],
  ["ТОО ПОСТАВЩИК", "", "04600000000024 ", "04600000000024 ", "Паста тестовая 300г", 2000, "1+1", 12, 12000],
  ["ТОО ПОСТАВЩИК", "", "4.6E+12", "04600000000031", "Сухари тестовые 200г", 900, 0.15, 0, 0],
  ["ТОО ПОСТАВЩИК", "", "", "", "Батончик без кода", 700, 0.2, 5, 700],
  ["", "", "", "", "", "", "", "", 18100],
];

describe("chain sales report", () => {
  it("reads numbers and barcodes the way chains write them", () => {
    assert.equal(parseAmount("6,765.0"), 6765);
    assert.equal(parseAmount("1 280,50"), 1280.5);
    assert.equal(parseAmount("45,934"), 45934, "a comma before three digits is a thousands separator");
    assert.equal(parseAmount("460,8"), 460.8);
    assert.equal(parseAmount(""), null);
    assert.ok(Number.isNaN(parseAmount("1+1")));
    assert.equal(parseBarcode(4600000000024), "4600000000024");
    assert.equal(parseBarcode(" 0046000000017 "), "0046000000017");
    assert.equal(parseBarcode("8.68323E+12"), null, "an exponent has lost the digits");
    assert.equal(parseBarcode(1234), null);
  });

  it("takes the total group of a report with a group per store and skips the subtotal and total rows", () => {
    const result = readChainReport([{ name: "Лист1", rows: storesReport }]);
    assert.ok(result.ok, JSON.stringify(result));
    assert.deepEqual(result.report, {
      sheet: "Лист1",
      rows: [
        { row: 8, barcode: "4600000000017", name: "ПЕЧЕНЬЕ ТЕСТОВОЕ 150Г", quantity: "9", amount: "3000" },
        { row: 9, barcode: "4600000000024", name: "ПАСТА ТЕСТОВАЯ 300Г", quantity: "4", amount: "1500" },
      ],
      skipped: [],
      fileTotal: 4500,
    });
  });

  it("refuses repeated store groups without a total instead of guessing", () => {
    const withoutTotal = storesReport.map((row, index) => (index === 4 ? row.map(cell => (cell === "Итого" ? "Магазин 3" : cell)) : row));
    const result = readChainReport([{ name: "Лист1", rows: withoutTotal }]);
    assert.equal(result.ok, false);
    assert.match(!result.ok ? result.error : "", /нет группы «Итого»/);
  });

  it("prefers the formatted GTIN, leaves out what was not sold and reports a row without a barcode", () => {
    const result = readChainReport([{ name: "Sheet1", rows: gtinTable }]);
    assert.ok(result.ok, JSON.stringify(result));
    assert.deepEqual(result.report.rows, [
      { row: 2, barcode: "04600000000017", name: "Печенье тестовое 150г", quantity: "36", amount: "5400" },
      { row: 3, barcode: "04600000000024", name: "Паста тестовая 300г", quantity: "12", amount: "12000" },
    ]);
    assert.deepEqual(result.report.skipped, [{ row: 5, name: "Батончик без кода", reason: "no_barcode" }]);
    assert.equal(result.report.fileTotal, 18100);
  });

  it("does not take our own calculation column for the chain's claim", () => {
    const rows: Cell[][] = [
      ["Наименование", "Штрих-код", "Количество", "Сумма компенсации", "Сумма компенсации (наш расчет)"],
      ["Печенье тестовое", "4600000000017", 10, 2500, 2400],
    ];
    const result = readChainReport([{ name: "Лист1", rows }]);
    assert.ok(result.ok);
    assert.equal(result.report.rows[0].amount, "2500");
  });

  it("does not take an agreement without sold pieces for a report, and looks past sheets without one", () => {
    const agreement: Cell[][] = [
      ["", "", "Приложение №1"],
      ["№", "Штрих-код товара", "Наименование товара", "Цена закупа", "скидка %", "Начало", "Окончание"],
      [1, "4600000000017", "Печенье тестовое", 900, "30%", "01.06.2026", "30.06.2026"],
    ];
    const none = readChainReport([{ name: "Лист1", rows: agreement }]);
    assert.equal(none.ok, false);
    assert.match(!none.ok ? none.error : "", /штрих-кодом, количеством и суммой компенсации/);
    const second = readChainReport([{ name: "Лист1", rows: agreement }, { name: "Лист2", rows: gtinTable }]);
    assert.ok(second.ok && second.report.sheet === "Лист2");
  });

  it("does not take a product called like a total for the total row", () => {
    const rows: Cell[][] = [["Штрих-код", "Товар", "Продано", "Компенсация"], ["4600000000017", "Итого-печенье", 2, 100], ["", "Итого", 2, 100]];
    const result = readChainReport([{ name: "Лист1", rows }]);
    assert.ok(result.ok);
    assert.equal(result.report.rows.length, 1);
    assert.equal(result.report.fileTotal, 100);
  });

  it("reports unreadable numbers of a product row", () => {
    const rows: Cell[][] = [["Штрих-код", "Товар", "Продано", "Компенсация"], ["4600000000017", "Печенье", "много", 100]];
    const result = readChainReport([{ name: "Лист1", rows }]);
    assert.ok(result.ok);
    assert.deepEqual(result.report.skipped, [{ row: 2, name: "Печенье", reason: "bad_numbers" }]);
  });

  it("reads an .xlsx file: merged group titles, formulas and rich text", async () => {
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet("Лист1");
    sheet.addRow(["Контрагент", "", "", "Магазин 1", "", "Итого", ""]);
    sheet.mergeCells("D1:E1");
    sheet.mergeCells("F1:G1");
    sheet.addRow(["Номенклатура", "Код", "Штрих-Код", "Сумма компенсации", "Количество", "Сумма компенсации", "Количество"]);
    sheet.addRow(["ПОСТАВЩИК ТОО", "", "", 100, 1, 300, 3]);
    sheet.mergeCells("A3:C3");
    sheet.addRow([{ richText: [{ text: "ПЕЧЕНЬЕ " }, { text: "ТЕСТОВОЕ" }] }, "01", 4600000000017, 100, 1, { formula: "D4*3", result: 300 }, 3]);
    const bytes = await workbook.xlsx.writeBuffer();
    const sheets = await readWorkbookSheets(new Uint8Array(bytes as ArrayBuffer).buffer as ArrayBuffer);
    const result = readChainReport(sheets);
    assert.ok(result.ok, JSON.stringify(result));
    assert.deepEqual(result.report.rows, [{ row: 4, barcode: "4600000000017", name: "ПЕЧЕНЬЕ ТЕСТОВОЕ", quantity: "3", amount: "300" }]);
    assert.deepEqual(result.report.skipped, [], "the merged subtotal row is not a product");
  });
});
