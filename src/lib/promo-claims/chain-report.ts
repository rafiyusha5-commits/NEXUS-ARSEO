// Reading a chain's sales report of a promotion (расшифровка акции) from its Excel export (202612061000).
// Each chain exports it its own way: a 1C report with the parameters on top and a group of columns per store and a
// total group, a table with GTIN columns in English, and so on. What they have in common is a header row with a barcode
// column, a column of pieces sold and a column of the compensation asked. This finds that row by the meaning of its
// headers, takes the total group when the columns repeat per store, and returns the product rows; matching them to our
// products is the database's job (import_promo_claim_lines). Pure: no file or database access here.

export type Cell = string | number | boolean | null | undefined;
export type Sheet = { name: string; rows: Cell[][] };

export type ReportRow = { row: number; barcode: string; name: string; quantity: string; amount: string };
export type SkippedRow = { row: number; name: string; reason: "no_barcode" | "bad_numbers" };
export type ChainReport = { sheet: string; rows: ReportRow[]; skipped: SkippedRow[]; fileTotal: number | null };
export type ChainReportResult = { ok: true; report: ChainReport } | { ok: false; error: string };

const MAX_ROWS = 2000;
const HEADER_SEARCH_ROWS = 40;

const BARCODE = /штрих|gtin|\bean\b|barcode|баркод/;
const QUANTITY = /количеств|кол-во|^кол\.|sold|продано|продаж.*шт|quantity|\bqty\b/;
const AMOUNT = /компенсац|compensation|возмещ|сумма скидки|сумма бонуса|rebate amount/;
const NAME = /номенклатур|наименован|itemname|item name|^товар|product name/;
const CODE = /^код$|^код товара|артикул|^code$|^sku$/;
// \b of a JavaScript regex knows only Latin letters: the end of a Cyrillic word is checked by hand.
const TOTAL = /^(итого|всего|total)(?![\p{L}\d])/u;

function norm(value: Cell) {
  if (value === null || value === undefined) return "";
  return String(value).replace(/ /g, " ").replace(/\s+/g, " ").trim().toLowerCase().replace(/ё/g, "е");
}

function text(value: Cell) {
  if (value === null || value === undefined) return "";
  return String(value).replace(/ /g, " ").replace(/\s+/g, " ").trim();
}

// A number as the chains write it: a number cell, "6,765.0", "1 280,50", "45 934". Empty -> null, unreadable -> NaN.
export function parseAmount(value: Cell): number | null {
  if (typeof value === "number") return Number.isFinite(value) ? value : Number.NaN;
  const raw = text(value).replace(/[\s₸]/g, "").replace(/(тг|kzt)$/i, "");
  if (!raw) return null;
  let cleaned = raw;
  if (cleaned.includes(",") && cleaned.includes(".")) cleaned = cleaned.replace(/,/g, "");
  else if (/^-?\d{1,3}(,\d{3})+$/.test(cleaned)) cleaned = cleaned.replace(/,/g, "");
  else cleaned = cleaned.replace(",", ".");
  return /^-?\d+(\.\d+)?$/.test(cleaned) ? Number(cleaned) : Number.NaN;
}

// A barcode of 8 to 14 digits. A number cell keeps its digits; a text shown in exponent form ("8.68323E+12") has lost
// them and is not a barcode.
export function parseBarcode(value: Cell): string | null {
  if (typeof value === "number") {
    if (!Number.isInteger(value) || value <= 0) return null;
    const digits = String(value);
    return digits.length >= 8 && digits.length <= 14 ? digits : null;
  }
  const raw = text(value).replace(/\s/g, "");
  return /^\d{8,14}$/.test(raw) ? raw : null;
}

function round2(value: number) {
  return Math.round(value * 100) / 100;
}

// A decimal for the database: up to 6 decimals, no exponent.
function decimal(value: number) {
  return value.toFixed(6).replace(/\.?0+$/, "");
}

type Columns = { barcode: number[]; quantity: number; amount: number; name: number | null; code: number | null };

function matching(headers: string[], pattern: RegExp, from = 0) {
  return headers.flatMap((header, index) => (index >= from && header && pattern.test(header) ? [index] : []));
}

// The columns of the header row, or null when it is not one. When pieces and amounts repeat per store, the group under
// "Итого" in the rows above is taken; repeated groups without a total are not guessed.
function columnsOf(rows: Cell[][], headerIndex: number): Columns | { error: string } | null {
  const headers = (rows[headerIndex] ?? []).map(norm);
  const barcode = matching(headers, BARCODE);
  const quantities = matching(headers, QUANTITY);
  // Our own calculation added next to the chain's columns ("Сумма компенсации (наш расчет)") is not the chain's claim.
  const allAmounts = matching(headers, AMOUNT);
  const theirs = allAmounts.filter(index => !/наш|our/.test(headers[index]));
  const amounts = theirs.length ? theirs : allAmounts;
  if (!barcode.length || !quantities.length || !amounts.length) return null;
  let from = 0;
  if (quantities.length > 1) {
    const above = [rows[headerIndex - 1] ?? [], rows[headerIndex - 2] ?? []];
    const totalColumn = above.map(row => row.findIndex(cell => TOTAL.test(norm(cell)))).find(index => index >= 0);
    if (totalColumn === undefined) return { error: "В файле несколько групп колонок «Количество» и «Сумма компенсации», но нет группы «Итого» — оставьте в файле одну группу или итоговую" };
    from = totalColumn;
  }
  const quantity = quantities.find(index => index >= from);
  if (quantity === undefined) return null;
  // The amount of the same group: the nearest amount column at or after the start of the group.
  const amount = amounts.filter(index => index >= from).sort((a, b) => Math.abs(a - quantity) - Math.abs(b - quantity))[0];
  if (amount === undefined) return null;
  // The formatted GTIN first: a plain GTIN column is often shown in exponent form and has lost its digits.
  barcode.sort((a, b) => Number(headers[b].includes("formatted")) - Number(headers[a].includes("formatted")));
  const name = matching(headers, NAME)[0] ?? null;
  const code = matching(headers, CODE)[0] ?? null;
  return { barcode, quantity, amount, name, code };
}

function readSheet(sheet: Sheet): ChainReportResult | null {
  for (let headerIndex = 0; headerIndex < Math.min(sheet.rows.length, HEADER_SEARCH_ROWS); headerIndex += 1) {
    const columns = columnsOf(sheet.rows, headerIndex);
    if (!columns) continue;
    if ("error" in columns) return { ok: false, error: columns.error };
    const rows: ReportRow[] = [];
    const skipped: SkippedRow[] = [];
    let fileTotal: number | null = null;
    for (let index = headerIndex + 1; index < sheet.rows.length; index += 1) {
      const cells = sheet.rows[index] ?? [];
      const rowNumber = index + 1;
      const name = columns.name === null ? "" : text(cells[columns.name]);
      const first = cells.map(norm).find(Boolean) ?? "";
      const quantity = parseAmount(cells[columns.quantity]);
      const amount = parseAmount(cells[columns.amount]);
      const barcode = columns.barcode.map(column => parseBarcode(cells[column])).find(Boolean) ?? null;
      if (!barcode) {
        // The total row of the file: kept to compare with, not a product. Only a row without a barcode: a product may
        // be called anything.
        if (TOTAL.test(first)) {
          if (amount !== null && Number.isFinite(amount)) fileTotal = round2(amount);
          continue;
        }
        const barcodeTexts = columns.barcode.map(column => text(cells[column])).filter(Boolean);
        const codeLike = barcodeTexts.some(value => /\d/.test(value));
        // A total without a label: only an amount in the row.
        if (!name && !barcodeTexts.length && amount !== null && Number.isFinite(amount) && cells.filter(cell => text(cell)).length === 1) {
          fileTotal = round2(amount);
          continue;
        }
        // A group row (the supplier's subtotal) is not a product: it has no code of the chain, or its title is merged
        // over the name, code and barcode columns, so the barcode column holds words without digits.
        const code = columns.code === null ? "" : text(cells[columns.code]);
        const hasCode = Boolean(code) && code !== name;
        if ((name || codeLike) && (codeLike || hasCode || (columns.code === null && !barcodeTexts.length)) && quantity !== null) {
          skipped.push({ row: rowNumber, name: name || barcodeTexts[0], reason: "no_barcode" });
        }
        continue;
      }
      // Nothing sold: the chain lists the product but claims nothing for it.
      if ((quantity === null || quantity === 0) && (amount === null || amount === 0)) continue;
      if (quantity === null || amount === null || !Number.isFinite(quantity) || !Number.isFinite(amount) || quantity <= 0 || amount <= 0) {
        skipped.push({ row: rowNumber, name: name || barcode, reason: "bad_numbers" });
        continue;
      }
      rows.push({ row: rowNumber, barcode, name, quantity: decimal(quantity), amount: decimal(amount) });
      if (rows.length > MAX_ROWS) return { ok: false, error: `В файле больше ${MAX_ROWS} строк с товарами — разделите его` };
    }
    if (!rows.length && !skipped.length) continue;
    return { ok: true, report: { sheet: sheet.name, rows, skipped, fileTotal } };
  }
  return null;
}

// The first sheet with a recognisable header and product rows.
export function readChainReport(sheets: Sheet[]): ChainReportResult {
  for (const sheet of sheets) {
    const result = readSheet(sheet);
    if (result) return result;
  }
  return { ok: false, error: "Не нашли в файле строку заголовков со штрих-кодом, количеством и суммой компенсации" };
}

export const IMPORT_PROBLEMS: Record<string, string> = {
  no_barcode: "нет штрих-кода",
  bad_numbers: "не прочитали количество или сумму",
  unknown_barcode: "нет товара с таким штрих-кодом",
  box_barcode: "это штрих-код коробки, а не штуки",
  not_in_promo: "товара нет в промо или у него нет скидки",
};
