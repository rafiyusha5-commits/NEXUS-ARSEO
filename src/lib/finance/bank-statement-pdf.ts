// Bank statements as PDF (owner decision of 07.12.2026: the accountant downloads the statement as PDF; banks Alatau City
// Bank and Freedom Bank). The text layer of the PDF (src/lib/document-extraction/pdf-text.ts, read in an isolated worker)
// is turned back into the bank's table: the columns are found from where the cells of the operations begin and named by
// the column headers, rows begin with the date of an operation, wrapped cells are joined. Nothing is guessed: the sum of
// the operations must equal the bank's own turnovers and «ИТОГО», and opening + credit − debit must equal the closing
// balance; otherwise the statement is not loaded.
//
// Layouts seen: Alatau City Bank (sample of 07.12.2026, a landscape page rotated by 90°). Freedom Bank: no sample yet.
import type { PdfTextItem } from "../document-extraction/customs.ts";
import { parseStatementAmount, parseStatementDate, type BankPayment, type ParsedStatement } from "./bank-statement.ts";

export type StatementOperation = {
  row: number;
  date: string;
  time: string | null;
  postingDate: string;
  docNumber: string;
  direction: "in" | "out";
  amount: number;
  knp: string | null;
  purpose: string | null;
  counterpartyName: string | null;
  counterpartyBin: string | null;
  counterpartyBic: string | null;
  counterpartyAccount: string | null;
};

export type PdfStatement = {
  bank: string;
  account: string;
  currency: string;
  ownerBin: string | null;
  ownerName: string | null;
  periodFrom: string;
  periodTo: string;
  opening: number;
  closing: number;
  turnoverDebit: number;
  turnoverCredit: number;
  operations: StatementOperation[];
  problems: string[];
};

// x: where the text begins along its line, y: the line down the page, end: where it ends (when the PDF says), size: font size.
type Placed = { str: string; x: number; y: number; end: number | null; size: number; page: number };
type Column = "date" | "posting" | "doc" | "debit" | "credit" | "rate" | "equivalent" | "knp" | "purpose" | "counterparty" | "bin" | "bic" | "account";

const BANKS: { name: string; marker: RegExp }[] = [
  { name: "Alatau City Bank", marker: /Alatau City Bank/i },
];
// Column headers of the table, matched against the whole header text above a column (a header wraps over lines:
// «Дата / отражения / по счету»).
const HEADERS: [Column, RegExp][] = [
  ["date", /^Дата операции/i], ["posting", /^Дата отраж/i], ["doc", /^(№|No|N)\s*док/i], ["debit", /^Дебет/i], ["credit", /^Кредит/i],
  ["rate", /^Курс/i], ["equivalent", /^Эквивалент/i], ["knp", /^КНП/i], ["purpose", /^Назначение/i], ["counterparty", /^Корреспондент/i],
  ["bin", /^БИН\s*\/\s*ИИН/i], ["bic", /^БИК/i], ["account", /^Сч[её]т/i],
];
const REQUIRED: Column[] = ["date", "posting", "doc", "debit", "credit", "knp", "purpose", "counterparty", "bin", "account"];
const DATE = /^\d{2}\.\d{2}\.\d{4}$/;
const AMOUNT = /-?\d[\d  ]*,\d{2}/;
export const MAX_STATEMENT_OPERATIONS = 2000;

// The reading position of an item whatever the page rotation: x along the line, y down the page. The direction of the
// text in the item's own matrix tells how the page is turned (a page rotated by 90° keeps upright text in it).
function place(item: PdfTextItem, page: number): Placed {
  const [a, b, , , e, f] = item.transform;
  const size = Math.hypot(a, b) || 1;
  const at = (x: number, y: number) => ({ str: item.str, x, y, end: typeof item.width === "number" && item.width > 0 ? x + item.width : null, size, page });
  if (Math.abs(a) >= Math.abs(b)) return a >= 0 ? at(e, -f) : at(-e, f);
  return b > 0 ? at(f, e) : at(-f, -e);
}

// Items on one line (within half a point) left to right, lines top to bottom.
function lines(items: Placed[]) {
  const sorted = [...items].sort((p, q) => p.y - q.y || p.x - q.x);
  const result: Placed[][] = [];
  for (const item of sorted) {
    const last = result.at(-1);
    if (last && Math.abs(last[0].y - item.y) <= 0.5) last.push(item); else result.push([item]);
  }
  return result.map(line => line.sort((p, q) => p.x - q.x));
}
// The text of items in reading order. Pieces of one word (some PDF producers cut a word into several items) are joined
// without a space when one ends where the next begins; items on different lines or apart are joined with a space.
function textOf(items: Placed[]) {
  let text = "";
  let previous: Placed | null = null;
  for (const item of items) {
    const piece = item.str.trim();
    if (!piece) continue;
    const touching = previous && previous.end !== null && Math.abs(previous.y - item.y) <= 0.5 && item.x - previous.end < item.size * 0.15;
    // A line broken after a hyphen continues the same word or number: «SO-» + «2026-000101», «275 000-» + «00 тенге».
    const hyphenated = previous && Math.abs(previous.y - item.y) > 0.5 && text.endsWith("-") && /^[0-9A-Za-zА-Яа-яЁё]/.test(piece);
    text += !text ? piece : touching || hyphenated ? piece : ` ${piece}`;
    previous = item;
  }
  return text.replace(/\s+/g, " ").trim();
}

function amountAfter(text: string, label: RegExp) {
  const match = new RegExp(`${label.source}\\s*(${AMOUNT.source})`, "i").exec(text);
  return match ? parseStatementAmount(match[1].replace(/[  ]/g, "")) : null;
}

export function readPdfStatement(pages: (PdfTextItem[] | null)[]): PdfStatement {
  const placed = pages.map((items, index) => (items ?? []).filter(item => item.str.trim()).map(item => place(item, index)));
  const all = placed.flat();
  const fullText = lines(all).map(textOf).join("\n");
  const bank = BANKS.find(candidate => candidate.marker.test(fullText));
  if (!bank) throw new Error("Формат этой выписки Nexus пока не знает: загружаются выписки Alatau City Bank. Пришлите образец выписки другого банка.");

  // The header of the statement: the account with its currency, the owner, the period, balances and turnovers.
  const account = /Лицевой\s+сч[её]т:?\s*([A-Z]{2}\d{2}[0-9A-Z]{10,30})\s+([A-Z]{3})\b/i.exec(fullText);
  const period = /За период с (\d{2}\.\d{2}\.\d{4}) по (\d{2}\.\d{2}\.\d{4})/i.exec(fullText);
  const ownerBin = /ИИН\s*\(БИН\):?\s*(\d{12})\b/i.exec(fullText)?.[1] ?? null;
  const ownerName = /Клиент:?\s*([^\n]+(?:\n(?!ИИН)[^\n:]+)?)/i.exec(fullText)?.[1].replace(/\s+/g, " ").trim() ?? null;
  const opening = amountAfter(fullText, /Входящий остаток:?/);
  const closing = amountAfter(fullText, /Исходящий остаток:?/);
  const turnoverCredit = amountAfter(fullText, /Обороты по кредиту:?/);
  const turnoverDebit = amountAfter(fullText, /Обороты по дебету:?/);
  const missing = [
    !account && "счёт и валюта («Лицевой счет»)", !period && "период", opening === null && "входящий остаток",
    closing === null && "исходящий остаток", turnoverCredit === null && "обороты по кредиту", turnoverDebit === null && "обороты по дебету",
  ].filter(Boolean);
  if (missing.length) throw new Error(`В выписке не найдены: ${missing.join(", ")}. Это не выписка счёта или её вид изменился.`);
  const periodFrom = parseStatementDate(period![1]), periodTo = parseStatementDate(period![2]);
  if (!periodFrom || !periodTo || periodFrom > periodTo) throw new Error("Период выписки указан неверно.");

  // The table, page by page. Its header row begins with the line that names «Дебет» and «Кредит» and goes down while
  // the lines hold no digits; below it, the cells, up to «ИТОГО» or the first gap of more than 30 points (a page number).
  const header: Placed[] = [];
  const bodies: Placed[][] = [];
  let totals: { y: number; page: number } | null = null;
  placed.forEach((items, page) => {
    const pageLines = lines(items);
    const top = pageLines.findIndex(line => /Дебет/i.test(textOf(line)) && /Кредит/i.test(textOf(line)));
    if (top < 0) return;
    let bottom = top;
    while (bottom + 1 < pageLines.length && !/\d/.test(textOf(pageLines[bottom + 1])) && pageLines[bottom + 1][0].y - pageLines[bottom][0].y < 25) bottom++;
    if (!header.length) header.push(...pageLines.slice(top, bottom + 1).flat());
    const headerBottom = pageLines[bottom][0].y;
    const total = items.find(item => /^ИТОГО:?$/i.test(item.str.trim()) && item.y > headerBottom);
    if (total) totals = { y: total.y, page };
    const below = items.filter(item => item.y > headerBottom + 0.5 && (!total || item.y < total.y - 0.5)).sort((p, q) => p.y - q.y);
    const body: Placed[] = [];
    for (const item of below) {
      if (body.length && item.y - body.at(-1)!.y > 30) break;
      body.push(item);
    }
    bodies[page] = body;
  });
  if (!header.length) throw new Error("В выписке не найдена таблица операций (нет заголовка с колонками «Дебет» и «Кредит»).");

  // Column boundaries: where the lines of cells begin (cells are left-aligned with the same padding). Only the beginning
  // of a cell's line counts: not the rest of a word or the next word on the same line (an item that begins within half a
  // letter's width after another one ends).
  const body = bodies.flat();
  // Items by page and line, so that each item is compared only with its own line.
  const byLine = new Map<string, Placed[]>();
  for (const item of body) {
    for (const key of [`${item.page}:${Math.floor(item.y)}`, `${item.page}:${Math.floor(item.y) + 1}`]) byLine.set(key, [...(byLine.get(key) ?? []), item]);
  }
  const continues = (item: Placed) => (byLine.get(`${item.page}:${Math.floor(item.y)}`) ?? []).some(other => other !== item && other.end !== null &&
    Math.abs(other.y - item.y) <= 0.5 && other.x < item.x && item.x - other.end < item.size * 0.5);
  const columnLefts: number[] = [];
  const starts = body.filter(item => !continues(item)).map(item => Math.round(item.x * 2) / 2).sort((p, q) => p - q);
  for (const x of starts) if (!columnLefts.length || x - columnLefts.at(-1)! > 3) columnLefts.push(x);
  // Each column is named by the header text above it (a header is centred in its column, so it begins right of the
  // column's left edge). A column with no cells at all has no left edge: its header joins the column on its left and
  // only the first name counts.
  const leftOf = (x: number) => [...columnLefts].reverse().find(left => left <= x + 1);
  const headerText = new Map<number, Placed[]>();
  for (const item of header) {
    const left = leftOf(item.x);
    if (left !== undefined) headerText.set(left, [...(headerText.get(left) ?? []), item]);
  }
  const named = new Map<number, Column>();
  for (const [left, items] of headerText) {
    const text = textOf(items.sort((p, q) => p.y - q.y || p.x - q.x));
    const found = HEADERS.find(([, pattern]) => pattern.test(text));
    if (found && ![...named.values()].includes(found[0])) named.set(left, found[0]);
  }
  const missingColumns = REQUIRED.filter(column => ![...named.values()].includes(column));
  if (missingColumns.length) throw new Error(`Не найдены колонки таблицы: ${missingColumns.join(", ")}. Вид выписки изменился — пришлите образец.`);
  // A cluster of starts without a header of its own belongs to the column on its left.
  const columnAt = (x: number) => {
    let found: Column | null = null;
    for (const left of columnLefts) if (left <= x + 1.5 && named.has(left)) found = named.get(left)!;
    return found;
  };

  // Rows: an operation begins where a date stands in the first column. Cells left before the first date of a page
  // continue the last operation of the previous page.
  type Row = { cells: Map<Column, Placed[]>; page: number };
  const rows: Row[] = [];
  bodies.forEach((body, page) => {
    if (!body) return;
    for (const item of [...body].sort((p, q) => p.y - q.y || p.x - q.x)) {
      const column = columnAt(item.x);
      if (!column) continue;
      const starts = column === "date" && DATE.test(item.str.trim()) &&
        !(rows.at(-1)?.page === page && rows.at(-1)!.cells.get("date")?.some(cell => Math.abs(cell.y - item.y) <= 0.5));
      if (starts) rows.push({ cells: new Map(), page });
      const row = rows.at(-1);
      if (!row) continue;
      row.cells.set(column, [...(row.cells.get(column) ?? []), item]);
    }
  });
  if (rows.length > MAX_STATEMENT_OPERATIONS) throw new Error(`В одной выписке допускается не более ${MAX_STATEMENT_OPERATIONS} операций.`);

  const problems: string[] = [];
  const operations: StatementOperation[] = [];
  rows.forEach((row, index) => {
    const number = index + 1;
    const cell = (column: Column) => {
      const items = (row.cells.get(column) ?? []).sort((p, q) => p.page - q.page || p.y - q.y || p.x - q.x);
      return textOf(items);
    };
    const [dateText, timeText] = cell("date").split(" ");
    const date = parseStatementDate(dateText);
    const time = /^\d{2}:\d{2}(:\d{2})?$/.test(timeText ?? "") ? timeText.slice(0, 5) : null;
    const postingDate = parseStatementDate(cell("posting").split(" ")[0]);
    const docNumber = cell("doc").replace(/\s+/g, "").replace(/-$/, "");
    const debit = parseStatementAmount(cell("debit").replace(/\s/g, ""));
    const credit = parseStatementAmount(cell("credit").replace(/\s/g, ""));
    const label = `Операция ${number}${docNumber ? ` (№ ${docNumber})` : ""}`;
    if (!date || !postingDate) { problems.push(`${label}: нет даты операции или даты отражения`); return; }
    if (!docNumber) { problems.push(`${label}: нет номера документа`); return; }
    // The time is part of the operation's identity (owner decision of 07.12.2026): without it the row is not loaded.
    if (!time) { problems.push(`${label}: нет времени операции`); return; }
    if (debit === null || credit === null || debit < 0 || credit < 0 || (debit > 0) === (credit > 0)) {
      problems.push(`${label}: должна быть заполнена одна сумма — дебет или кредит`);
      return;
    }
    const bin = cell("bin").replace(/\s/g, "");
    const counterpartyAccount = cell("account").replace(/\s/g, "").toUpperCase();
    const knp = cell("knp");
    if (bin && !/^\d{12}$/.test(bin)) problems.push(`${label}: БИН/ИИН корреспондента не из 12 цифр`);
    if (knp && !/^\d{3}$/.test(knp)) problems.push(`${label}: КНП не из трёх цифр`);
    if (counterpartyAccount && !/^[A-Z]{2}\d{2}[0-9A-Z]{10,30}$/.test(counterpartyAccount)) problems.push(`${label}: счёт корреспондента прочитан неверно`);
    operations.push({
      row: number, date, time, postingDate, docNumber,
      direction: credit > 0 ? "in" : "out", amount: credit > 0 ? credit : debit,
      knp: knp || null, purpose: cell("purpose") || null, counterpartyName: cell("counterparty") || null,
      counterpartyBin: bin || null, counterpartyBic: cell("bic").replace(/\s/g, "").toUpperCase() || null,
      counterpartyAccount: counterpartyAccount || null,
    });
  });

  // The bank's own sums: every operation read, none read twice.
  const cents = (value: number) => Math.round(value * 100);
  const sumDebit = operations.filter(op => op.direction === "out").reduce((sum, op) => sum + cents(op.amount), 0);
  const sumCredit = operations.filter(op => op.direction === "in").reduce((sum, op) => sum + cents(op.amount), 0);
  const rub = (value: number) => (value / 100).toLocaleString("ru-RU", { minimumFractionDigits: 2 }).replace(/[\u00a0\u202f]/g, " ");
  if (sumDebit !== cents(turnoverDebit!)) problems.push(`Сумма списаний ${rub(sumDebit)} не равна оборотам по дебету ${rub(cents(turnoverDebit!))}`);
  if (sumCredit !== cents(turnoverCredit!)) problems.push(`Сумма поступлений ${rub(sumCredit)} не равна оборотам по кредиту ${rub(cents(turnoverCredit!))}`);
  if (cents(opening!) + cents(turnoverCredit!) - cents(turnoverDebit!) !== cents(closing!)) {
    problems.push("Входящий остаток + обороты по кредиту − обороты по дебету не равны исходящему остатку");
  }
  const totalRow = totals as { y: number; page: number } | null;
  if (totalRow) {
    const near = (placed[totalRow.page] ?? []).filter(item => item.y >= totalRow.y - 0.5 && item.y <= totalRow.y + 15);
    const sumIn = (column: Column) => parseStatementAmount(textOf(near.filter(item => columnAt(item.x) === column)).replace(/\s/g, ""));
    const totalDebit = sumIn("debit"), totalCredit = sumIn("credit");
    if (totalDebit === null || totalCredit === null) problems.push("Строка «ИТОГО» прочитана неверно");
    else if (cents(totalDebit) !== sumDebit || cents(totalCredit) !== sumCredit) problems.push("Сумма операций не равна строке «ИТОГО»");
  } else if (operations.length) problems.push("В выписке нет строки «ИТОГО»");

  return {
    bank: bank.name, account: account![1].toUpperCase(), currency: account![2].toUpperCase(), ownerBin, ownerName,
    periodFrom, periodTo, opening: opening!, closing: closing!, turnoverDebit: turnoverDebit!, turnoverCredit: turnoverCredit!,
    operations, problems,
  };
}

// The identity of an operation in Nexus (owner decision of 07.12.2026): the account and currency (added by the database),
// the date and time of the operation to the minute, the bank's document number, the direction and the amount. A
// statement loaded again, or another statement covering the same days, finds the same operations.
export function operationIdentity(operation: Pick<StatementOperation, "date" | "time" | "docNumber" | "direction" | "amount">) {
  return `${operation.date}T${operation.time ?? "--:--"}|${operation.docNumber}|${operation.direction}|${operation.amount.toFixed(2)}`;
}

// Incoming operations in the shape the receivables import takes (src/lib/finance/bank-statement.ts).
export function toParsedStatement(statement: PdfStatement): ParsedStatement {
  const incoming: BankPayment[] = statement.operations.filter(op => op.direction === "in").map(op => ({
    rowNumber: op.row,
    recipient_account: statement.account,
    operation_id: operationIdentity(op),
    identity_source: "statement",
    doc_number: op.docNumber,
    doc_date: op.postingDate,
    amount: op.amount,
    payer_name: op.counterpartyName,
    payer_bin: op.counterpartyBin,
    payer_account: op.counterpartyAccount,
    purpose: op.purpose,
  }));
  return {
    accounts: [statement.account], periodFrom: statement.periodFrom, periodTo: statement.periodTo, currency: statement.currency,
    documents: statement.operations.length, outgoing: statement.operations.length - incoming.length, incoming, problems: statement.problems,
  };
}
