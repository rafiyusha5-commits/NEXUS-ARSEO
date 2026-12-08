import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { readPdfText } from "../../src/lib/document-extraction/pdf-text.ts";
import type { PdfTextItem } from "../../src/lib/document-extraction/customs.ts";
import { operationIdentity, readPdfStatement, toParsedStatement } from "../../src/lib/finance/bank-statement-pdf.ts";

// Bank statements as PDF (202612071000). The items below copy the geometry of the Alatau City Bank statement of
// 07.12.2026 (a landscape page rotated by 90°: the text matrix is [0, s, −s, 0, down, across]); the names, accounts,
// BINs and amounts are made up.
const OWNER = "990000000099";
const COLUMNS = { date: 11, posting: 73, doc: 119.6, debit: 150.6, credit: 197.1, rate: 243.6, equivalent: 290.2, knp: 367.7, purpose: 391,
  counterparty: 515.1, bin: 608.1, bic: 670.1, account: 724.4 };
const item = (str: string, across: number, down: number, size = 8): PdfTextItem =>
  ({ str, transform: [0, size, -size, 0, down, across], width: str.length * size * 0.5 });
const money = (value: number) => value.toLocaleString("ru-RU", { minimumFractionDigits: 2 }).replace(/ /g, " ");

type Operation = { date: string; time: string; doc: string[]; debit: string[]; credit: string[]; knp: string; purpose: string[];
  counterparty: string[]; bin: string; bic: string; account: string };
function header(down: number) {
  return [
    item("Дата операции", 12.7, down), item("Дата", 86, down), item("отражения", 74.3, down + 12), item("по счету", 79.3, down + 24),
    item("No док", 122, down), item("Дебет", 161.2, down), item("Кредит", 205.6, down), item("Курс НБ РК", 244.5, down),
    item("Эквивалент в теңге", 290.6, down), item("по курсу НБ РК", 299.4, down + 12), item("КНП", 370.1, down),
    item("Назначение платежа", 412.1, down), item("Корреспондент", 531.2, down), item("БИН/ИИН", 620.1, down),
    item("БИК корр.", 677.2, down), item("Счет", 768.7, down),
  ];
}
function cells(operation: Operation, down: number) {
  const column = (lines: string[], across: number) => lines.map((line, index) => item(line, across, down + index * 12));
  return [
    ...column([operation.date, operation.time], COLUMNS.date), item(operation.date, COLUMNS.posting, down),
    ...column(operation.doc, COLUMNS.doc), ...column(operation.debit, COLUMNS.debit), ...column(operation.credit, COLUMNS.credit),
    item("0", COLUMNS.rate, down), item("0,00", COLUMNS.equivalent, down), item(operation.knp, COLUMNS.knp, down),
    ...column(operation.purpose, COLUMNS.purpose), ...column(operation.counterparty, COLUMNS.counterparty), item(operation.bin, COLUMNS.bin, down),
    item(operation.bic, COLUMNS.bic, down), item(operation.account, COLUMNS.account, down),
  ];
}
const interest: Operation = { date: "07.12.2026", time: "09:05", doc: ["00-", "510001"], debit: ["0,00"], credit: ["12 064,17"], knp: "316",
  purpose: ["Выплата процентов по договору", "№ 777\\000001-26 от 05.01.2026", "Вкладчик: ТОО «Синтетика»"],
  counterparty: ["ТОО «Синтетика»"], bin: OWNER, bic: "SYNTKZKA", account: "KZ00999SYNTWF00000001" };
const deposit: Operation = { date: "07.12.2026", time: "09:40", doc: ["00-", "520002"], debit: ["0,00"], credit: ["14 210", "553,08"], knp: "322",
  purpose: ["Выплата вклада по Договору №", "777\\000001-26 от 05.01.2026."], counterparty: ["ТОО «Синтетика»"], bin: OWNER, bic: "SYNTKZKA",
  account: "KZ00999SYNTDB00000001" };
const customer: Operation = { date: "07.12.2026", time: "11:02", doc: ["77"], debit: ["0,00"], credit: ["50 000,00"], knp: "710",
  purpose: ["Оплата за товар по счёту SO-", "2026-000123 без НДС"], counterparty: ["ТОО «Покупатель»"], bin: "990000000021", bic: "SYNBKZKX",
  account: "KZ00999SYNTCU00000001" };
const carrier: Operation = { date: "07.12.2026", time: "13:20", doc: ["2041"], debit: ["275 000,00"], credit: ["0,00"], knp: "819",
  purpose: ["Оплата за грузоперевозки", "Караганда-Алматы согл счета №41", "от 07.12.2026г. Сумма 275 000-", "00 тенге без НДС."],
  counterparty: ["ИП Синтетический", "перевозчик"], bin: "880000000035", bic: "SYNBKZKX", account: "KZ00999SYNTCR00000001" };
const notary: Operation = { date: "07.12.2026", time: "16:45", doc: ["2058"], debit: ["18 450,00"], credit: ["0,00"], knp: "859",
  purpose: ["Оплата за услуги нотариальные", "согл АВР №73 от 07.12.2026г."], counterparty: ["ИП ВЫМЫШЛЕННАЯ", "ФАМИЛИЯ"],
  bin: "770000000258", bic: "SYNTKZKA", account: "KZ00999SYNTSV00000001" };
const OPERATIONS = [interest, deposit, customer, carrier, notary];

type Options = { opening?: string; closing?: string; turnoverDebit?: string; turnoverCredit?: string; total?: [string, string] | null;
  bank?: string; secondPage?: number; carry?: number };
function statement(operations: Operation[], options: Options = {}): (PdfTextItem[] | null)[] {
  const credit = operations.reduce((sum, op) => sum + Number(op.credit.join("").replace(/\s/g, "").replace(",", ".")), 0);
  const debit = operations.reduce((sum, op) => sum + Number(op.debit.join("").replace(/\s/g, "").replace(",", ".")), 0);
  const opening = options.opening ?? "1 000,00";
  const closing = options.closing ?? money(Number(opening.replace(/\s/g, "").replace(",", ".")) + credit - debit);
  const first: PdfTextItem[] = [
    item(options.bank ?? "АО «Alatau City Bank»", 729.8, 35, 10), item("ВЫПИСКА", 372.1, 47, 20),
    item("За период с 07.12.2026 по 07.12.2026", 316, 73, 12), item("Дата получения выписки: 07.12.2026 15:12", 301.7, 91, 12),
    item("Реквизиты:", 14, 123), item("Лицевой счет:", 14, 137), item("KZ00999SYNTTB00000001 KZT", 117.9, 137),
    item("Клиент:", 14, 152), item("ТОО «Синтетика»", 117.9, 152), item("ИИН (БИН):", 14, 177), item(OWNER, 117.9, 177),
    item("Обороты по кредиту:", 14, 192), item(options.turnoverCredit ?? money(credit), 117.9, 192),
    item("Обороты по дебету:", 14, 207), item(options.turnoverDebit ?? money(debit), 117.9, 207),
    item(`Входящий остаток: ${opening}`, 11, 238), item("Дата остатка: 07.12.2026", 586.4, 238),
    item(`Исходящий остаток: ${closing}`, 11, 268), item("Дата остатка: 07.12.2026", 586.4, 268),
    ...header(316),
  ];
  const pages: PdfTextItem[][] = [first];
  let down = 355;
  operations.forEach((operation, index) => {
    if (index === options.secondPage) {
      pages.push(header(33)); down = 72;
      // The last lines of the previous operation's purpose, cut by the page break, open the next page.
      const carried = operations[index - 1].purpose.slice(-(options.carry ?? 0));
      if (options.carry) { pages.at(-1)!.push(...carried.map((line, at) => item(line, COLUMNS.purpose, down + at * 12))); down += 12 * carried.length + 5; }
    }
    const next = options.carry && index + 1 === options.secondPage ? { ...operation, purpose: operation.purpose.slice(0, -options.carry) } : operation;
    pages.at(-1)!.push(...cells(next, down));
    down += 12 * Math.max(2, next.purpose.length, next.counterparty.length) + 15;
  });
  const total = options.total === undefined ? [money(debit), money(credit)] : options.total;
  if (total) pages.at(-1)!.push(item("ИТОГО:", 11, down), item(total[0], COLUMNS.debit, down), item(total[1], COLUMNS.credit, down));
  pages.at(-1)!.push(item(String(pages.length), 420, 580));
  return pages;
}

describe("bank statement PDF of Alatau City Bank", () => {
  it("reads the header and every operation of a rotated page, joining wrapped cells", () => {
    const read = readPdfStatement(statement(OPERATIONS));
    assert.equal(read.bank, "Alatau City Bank");
    assert.deepEqual([read.account, read.currency, read.ownerBin, read.ownerName, read.periodFrom, read.periodTo],
      ["KZ00999SYNTTB00000001", "KZT", OWNER, "ТОО «Синтетика»", "2026-12-07", "2026-12-07"]);
    assert.deepEqual([read.opening, read.turnoverCredit, read.turnoverDebit, read.closing], [1000, 14272617.25, 293450, 13980167.25]);
    assert.deepEqual(read.problems, []);
    assert.deepEqual(read.operations.map(op => [op.direction, op.amount, op.docNumber, op.time]), [
      ["in", 12064.17, "00-510001", "09:05"], ["in", 14210553.08, "00-520002", "09:40"], ["in", 50000, "77", "11:02"],
      ["out", 275000, "2041", "13:20"], ["out", 18450, "2058", "16:45"],
    ]);
    const [, , paid, freight, services] = read.operations;
    assert.equal(paid.purpose, "Оплата за товар по счёту SO-2026-000123 без НДС", "a line broken after a hyphen continues the word");
    assert.equal(freight.purpose, "Оплата за грузоперевозки Караганда-Алматы согл счета №41 от 07.12.2026г. Сумма 275 000-00 тенге без НДС.");
    assert.deepEqual([freight.counterpartyName, freight.counterpartyBin, freight.counterpartyBic, freight.counterpartyAccount, freight.knp],
      ["ИП Синтетический перевозчик", "880000000035", "SYNBKZKX", "KZ00999SYNTCR00000001", "819"]);
    assert.equal(services.counterpartyName, "ИП ВЫМЫШЛЕННАЯ ФАМИЛИЯ");
  });

  it("follows the table onto the next page under its repeated header", () => {
    const read = readPdfStatement(statement(OPERATIONS, { secondPage: 3 }));
    assert.deepEqual(read.problems, []);
    assert.deepEqual(read.operations.map(op => op.docNumber), ["00-510001", "00-520002", "77", "2041", "2058"]);
  });

  it("continues an operation cut by a page break with the lines before the first date of the next page", () => {
    const pages = statement(OPERATIONS, { secondPage: 4, carry: 2 });
    assert.ok(pages[1]!.some(entry => entry.str === "00 тенге без НДС."), "the carrier's last lines are on the second page");
    const read = readPdfStatement(pages);
    assert.deepEqual(read.problems, []);
    assert.equal(read.operations.length, 5);
    assert.equal(read.operations[3].purpose, "Оплата за грузоперевозки Караганда-Алматы согл счета №41 от 07.12.2026г. Сумма 275 000-00 тенге без НДС.");
    assert.equal(read.operations[4].purpose, "Оплата за услуги нотариальные согл АВР №73 от 07.12.2026г.");
  });

  it("refuses a statement whose operations do not add up to the bank's own totals", () => {
    const turnover = readPdfStatement(statement(OPERATIONS, { turnoverDebit: "293 451,00", closing: "13 980 166,25" }));
    assert.deepEqual(turnover.problems, ["Сумма списаний 293 450,00 не равна оборотам по дебету 293 451,00"]);
    const balance = readPdfStatement(statement(OPERATIONS, { closing: "13 980 167,26" }));
    assert.deepEqual(balance.problems, ["Входящий остаток + обороты по кредиту − обороты по дебету не равны исходящему остатку"]);
    const total = readPdfStatement(statement(OPERATIONS, { total: ["293 450,00", "14 272 617,26"] }));
    assert.deepEqual(total.problems, ["Сумма операций не равна строке «ИТОГО»"]);
    assert.deepEqual(readPdfStatement(statement(OPERATIONS, { total: null })).problems, ["В выписке нет строки «ИТОГО»"]);
    // An operation lost from the table (here: its amount in no column) shows in the totals, not silently.
    const lost = readPdfStatement(statement([...OPERATIONS.slice(0, 4), { ...notary, debit: ["0,00"] }], { turnoverDebit: "293 450,00", closing: "13 980 167,25", total: ["293 450,00", "14 272 617,25"] }));
    assert.ok(lost.problems.includes("Операция 5 (№ 2058): должна быть заполнена одна сумма — дебет или кредит"), lost.problems.join("; "));
    assert.ok(lost.problems.some(problem => problem.startsWith("Сумма списаний 275 000,00")), lost.problems.join("; "));
  });

  it("does not read a statement of a bank it does not know or without the account", () => {
    assert.throws(() => readPdfStatement(statement(OPERATIONS, { bank: "АО «Другой Банк»" })), /пока не знает/);
    const pages = statement(OPERATIONS);
    assert.throws(() => readPdfStatement([pages[0]!.filter(entry => !entry.str.startsWith("KZ00999SYNTTB"))]), /счёт и валюта/);
    assert.throws(() => readPdfStatement([pages[0]!.filter(entry => entry.str !== "Дебет")]), /таблица операций/);
  });

  it("hands incoming operations to the receivables import with the statement's identity", () => {
    const read = readPdfStatement(statement(OPERATIONS));
    const parsed = toParsedStatement(read);
    assert.deepEqual([parsed.accounts, parsed.currency, parsed.documents, parsed.outgoing], [["KZ00999SYNTTB00000001"], "KZT", 5, 2]);
    assert.deepEqual(parsed.incoming.map(payment => payment.operation_id), [
      "2026-12-07T09:05|00-510001|in|12064.17", "2026-12-07T09:40|00-520002|in|14210553.08", "2026-12-07T11:02|77|in|50000.00",
    ]);
    assert.deepEqual(parsed.incoming[2], {
      rowNumber: 3, recipient_account: "KZ00999SYNTTB00000001", operation_id: "2026-12-07T11:02|77|in|50000.00", identity_source: "statement",
      doc_number: "77", doc_date: "2026-12-07", amount: 50000, payer_name: "ТОО «Покупатель»", payer_bin: "990000000021",
      payer_account: "KZ00999SYNTCU00000001", purpose: "Оплата за товар по счёту SO-2026-000123 без НДС",
    });
    assert.equal(operationIdentity({ date: "2026-12-07", time: null, docNumber: "5", direction: "out", amount: 10 }), "2026-12-07T--:--|5|out|10.00");
  });

  it("reads a PDF printed by Chromium through the isolated worker (synthetic, 30 operations on two pages)", async () => {
    const { pages } = await readPdfText(new Uint8Array(readFileSync(new URL("../fixtures/finance/bank-statement-alatau-synthetic.pdf", import.meta.url))));
    assert.ok(pages.length >= 2, `pages: ${pages.length}`);
    const read = readPdfStatement(pages);
    assert.deepEqual(read.problems, []);
    assert.equal(read.operations.length, 30);
    assert.deepEqual([read.turnoverDebit, read.turnoverCredit, read.closing], [1760701.8, 159409859.64, 157699157.84]);
    assert.equal(read.operations.filter(op => op.direction === "in" && op.counterpartyBin === OWNER).length, 12);
    assert.equal(read.operations[1].purpose, "Оплата за товар по счёту SO-2026-000101 без НДС");
    assert.ok(read.operations.every(op => /^KZ00999SYNT[A-Z]{2}\d{7,8}$/.test(op.counterpartyAccount ?? "")), "accounts read whole");
  });
});
