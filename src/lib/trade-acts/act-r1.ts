// Reading a chain's act of completed works (АВР, form Р-1) from the text items of its PDF (202612061100).
// The chains and their agents invoice the retro bonus, promotions and marketing with this form: the executor with its
// BIN, the number and date of the act, the contract, then a table of services with the cost (with VAT) and the VAT in
// it, and a total row. The text layer of these PDFs glues the cells together ("товарооборотатг1125 400,00125 400,00"),
// so the table is rebuilt from the positions of the text items: a row is the items at one height, a service line is a
// numbered row with amounts, and the words of a wrapped name sit on rows of their own next to it.
// What a line means (kind, period, the chain named in it) is suggested by lineMeaning; the employee checks it.

import type { PdfTextItem } from "../document-extraction/customs.ts";

export type ActLine = { no: number; description: string; amount: number; vat: number };
export type Act = {
  executorBin: string; executorName: string; number: string; date: string; contract: string | null;
  lines: ActLine[]; total: number | null; vatTotal: number | null;
};
export type ActResult = { ok: true; act: Act } | { ok: false; error: string };

type Cell = { text: string; x: number; y: number };
type Row = { y: number; cells: Cell[] };

const ROW_TOLERANCE = 2;
const DATE = /^(\d{2})\.(\d{2})\.(\d{4})$/;
const BIN = /^\d{12}$/;
// An amount as the acts write it: "125 400,00", "7,250.00", "300 000,00", "512,40".
const MONEY = /^\d{1,3}(?:[  ,]\d{3})*[.,]\d{2}$|^\d+[.,]\d{2}$/;

function rowsOf(items: PdfTextItem[]): Row[] {
  const cells = items
    .filter(item => item.str.trim())
    .map(item => ({ text: item.str.replace(/\s+/g, " ").trim(), x: item.transform[4], y: item.transform[5] }))
    .sort((a, b) => b.y - a.y || a.x - b.x);
  const rows: Row[] = [];
  for (const cell of cells) {
    const row = rows.find(candidate => Math.abs(candidate.y - cell.y) <= ROW_TOLERANCE);
    if (row) row.cells.push(cell);
    else rows.push({ y: cell.y, cells: [cell] });
  }
  for (const row of rows) row.cells.sort((a, b) => a.x - b.x);
  return rows.sort((a, b) => b.y - a.y);
}

export function parseMoney(text: string): number | null {
  const raw = text.replace(/ /g, " ").trim();
  if (!MONEY.test(raw)) return null;
  const decimals = raw.slice(-2);
  const whole = raw.slice(0, -3).replace(/[ ,.]/g, "");
  return Number(`${whole}.${decimals}`);
}

function isoDate(text: string) {
  const match = DATE.exec(text.trim());
  if (!match) return null;
  const [, day, month, year] = match;
  const iso = `${year}-${month}-${day}`;
  const date = new Date(`${iso}T00:00:00Z`);
  return Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== iso ? null : iso;
}

const nearest = <T extends { y: number }>(list: T[], y: number) =>
  list.slice().sort((a, b) => Math.abs(a.y - y) - Math.abs(b.y - y) || a.y - b.y)[0];

// The executor's short name: the name in quotes ("Сеть Тест" -> ТОО «Сеть Тест»), or the text up to the address.
function shortName(text: string) {
  const quoted = /["«]([^"»]{2,120})["»]/.exec(text);
  if (quoted) return `ТОО «${quoted[1].trim()}»`;
  return text.split(",")[0].trim().slice(0, 200);
}

export function readActR1(pages: (PdfTextItem[] | null)[]): ActResult {
  const items = pages.flatMap(page => page ?? []);
  const text = items.map(item => item.str).join(" ");
  if (!/АКТ ВЫПОЛНЕННЫХ РАБОТ/i.test(text)) return { ok: false, error: "Это не акт выполненных работ (форма Р-1)" };
  // Several pages are read as one: rows of later pages are moved below the earlier ones.
  const rows: Row[] = [];
  let offset = 0;
  for (const page of pages) {
    const pageRows = rowsOf(page ?? []);
    const low = Math.min(...pageRows.map(row => row.y), 0);
    const high = Math.max(...pageRows.map(row => row.y), 0);
    for (const row of pageRows) rows.push({ y: row.y - offset, cells: row.cells.map(cell => ({ ...cell, y: cell.y - offset })) });
    offset += high - low + 100;
  }

  // The executor: the BIN next to the label «Исполнитель» (the customer's BIN is next to «Заказчик»).
  const labelRow = rows.find(row => row.cells.some(cell => /^Исполнитель/i.test(cell.text)));
  const bins = rows.flatMap(row => row.cells.filter(cell => BIN.test(cell.text)));
  if (!labelRow || !bins.length) return { ok: false, error: "В акте не нашли исполнителя и его БИН" };
  const executorBin = nearest(bins, labelRow.y).text;
  const nameCells = rows.filter(row => Math.abs(row.y - labelRow.y) <= 14)
    .flatMap(row => row.cells)
    .filter(cell => /(ТОО|TOO|Товарищество|ИП|АО)(?![\p{L}])|["«]/iu.test(cell.text) && !/^Исполнитель/i.test(cell.text));
  const executorName = nameCells.length ? shortName(nearest(nameCells, labelRow.y).text) : executorBin;

  // Number and date of the act: on the row of its title or right next to it.
  const titleRow = rows.find(row => row.cells.some(cell => /АКТ ВЫПОЛНЕННЫХ РАБОТ/i.test(cell.text)))!;
  const near = rows.filter(row => Math.abs(row.y - titleRow.y) <= 4).flatMap(row => row.cells);
  const dateCell = near.find(cell => isoDate(cell.text));
  const numberCell = near.find(cell => !isoDate(cell.text) && !/АКТ ВЫПОЛНЕННЫХ/i.test(cell.text) && /\d/.test(cell.text));
  if (!dateCell || !numberCell) return { ok: false, error: "В акте не нашли номер и дату" };

  const contractRow = rows.find(row => row.cells.some(cell => /^Договор/i.test(cell.text)));
  const contract = contractRow
    ? contractRow.cells.filter(cell => !/^(Договор|Номер|Дата)/i.test(cell.text)).map(cell => cell.text).join(" ").trim() || null
    : null;

  // The table: below the row of column numbers 1…9, down to «Итого».
  const headerIndex = rows.findIndex(row => row.cells.length >= 8 && row.cells.every((cell, index) => cell.text === String(index + 1)));
  const totalIndex = rows.findIndex((row, index) => index > headerIndex && /^Итого/i.test(row.cells[0]?.text ?? ""));
  if (headerIndex < 0 || totalIndex < 0) return { ok: false, error: "В акте не нашли таблицу услуг с итогом" };
  const header = rows[headerIndex].cells;
  // The column numbers are centred: the name column starts right after the number of column 1 and ends before 3.
  const nameFrom = header[0].x + 8;
  const nameTo = header[2].x - 5;
  const tableRows = rows.slice(headerIndex + 1, totalIndex);
  const anchors = tableRows.flatMap(row => {
    const money = row.cells.map(cell => parseMoney(cell.text)).filter((value): value is number => value !== null);
    const first = row.cells[0];
    if (!first || !/^\d{1,3}$/.test(first.text) || first.x > nameFrom || money.length < 2) return [];
    return [{ y: row.y, no: Number(first.text), amount: money[money.length - 2], vat: money[money.length - 1], words: [] as Cell[] }];
  });
  if (!anchors.length) return { ok: false, error: "В таблице акта не нашли строк с суммами" };
  // The words of the names, each to the service line nearest to it.
  for (const row of tableRows) {
    for (const cell of row.cells) {
      if (cell.x < nameFrom || cell.x >= nameTo || parseMoney(cell.text) !== null) continue;
      nearest(anchors, row.y).words.push(cell);
    }
  }
  const lines = anchors.map(anchor => ({
    no: anchor.no, amount: anchor.amount, vat: anchor.vat,
    description: anchor.words.sort((a, b) => b.y - a.y || a.x - b.x).map(cell => cell.text).join(" ").replace(/\s+/g, " ").trim(),
  }));
  const totals = rows[totalIndex].cells.map(cell => parseMoney(cell.text)).filter((value): value is number => value !== null);
  return {
    ok: true,
    act: {
      executorBin, executorName, number: numberCell.text.trim(), date: isoDate(dateCell.text)!, contract,
      lines, total: totals.length >= 2 ? totals[totals.length - 2] : null, vatTotal: totals.length >= 2 ? totals[totals.length - 1] : null,
    },
  };
}

// What a service line is about. Kinds as in trade_payments; logistics, advertising, equipment rent and everything
// else that is neither a retro bonus nor a promotion counts as marketing (owner, 06.12.2026).
export type PaymentKind = "retro_bonus" | "data_fee" | "marketing_payment" | "promo_bonus";
export type LineMeaning = { kind: PaymentKind; periodStart: string; periodEnd: string; chain: string | null };

const MONTHS: Array<[RegExp, number]> = [
  [/январ/, 1], [/феврал/, 2], [/март/, 3], [/апрел/, 4], [/(^|[^\p{L}])ма[йяе]([^\p{L}]|$)/u, 5], [/июн/, 6], [/июл/, 7],
  [/август/, 8], [/сентябр/, 9], [/октябр/, 10], [/ноябр/, 11], [/декабр/, 12],
];
// The chain is named after its legal form: «…, ТОО "Сеть Альфа"», «(за январь-март, ТОО Сеть Бета Kazakhstan)».
const LEGAL_FORM = /(^|[^\p{L}])(ТОО|TOO|АО|ИП)(?![\p{L}])/u;

function monthEnd(year: number, month: number) {
  return new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10);
}
const monthStart = (year: number, month: number) => `${year}-${String(month).padStart(2, "0")}-01`;

export function lineMeaning(description: string, actDate: string): LineMeaning {
  const lower = description.toLowerCase().replace(/ё/g, "е");
  const kind: PaymentKind = /ретро|товарооборот/.test(lower) ? "retro_bonus"
    : /акци|снижени[ея] цен|промо/.test(lower) ? "promo_bonus"
    : /данны[ех] о продаж|отчет[а-я]* о продаж/.test(lower) ? "data_fee"
    : "marketing_payment";
  const form = LEGAL_FORM.exec(description);
  const before = (form ? lower.slice(0, form.index) : lower);
  const chain = form
    ? description.slice(form.index + form[0].length).replace(/^[\s"«]+|[\s"»).,]+$/g, "").replace(/["«»]/g, "").trim() || null
    : null;
  // Months named before the chain; a range "январь-март" spans them. Without a month: the month of the act.
  const found = MONTHS.flatMap(([pattern, month]) => {
    const match = pattern.exec(before);
    return match ? [{ month, at: match.index }] : [];
  }).sort((a, b) => a.at - b.at);
  const actYear = Number(actDate.slice(0, 4));
  const actMonth = Number(actDate.slice(5, 7));
  let first = found.length ? found[0].month : actMonth;
  let last = found.length ? found[found.length - 1].month : actMonth;
  if (last < first) [first, last] = [last, first];
  // A month later than the act's is of the year before (an act of January for December).
  const year = last > actMonth ? actYear - 1 : actYear;
  return { kind, periodStart: monthStart(year, first), periodEnd: monthEnd(year, last), chain };
}
