import ExcelJS from "exceljs";
import type { Cell, Sheet } from "./chain-report.ts";

// The sheets of an .xlsx file as rows of plain values for readChainReport. Formulas give their saved result, rich text
// its text; dates are not needed by the report and come as ISO dates.
const MAX_SHEET_ROWS = 5000;
const MAX_COLUMNS = 80;

type Value = ExcelJS.CellValue;

function plain(value: Value): Cell {
  if (value === null || value === undefined) return null;
  if (typeof value === "number" || typeof value === "string" || typeof value === "boolean") return value;
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  if (typeof value === "object") {
    if ("richText" in value && Array.isArray(value.richText)) return value.richText.map(part => part.text).join("");
    if ("result" in value) return plain(value.result as Value);
    if ("text" in value && typeof value.text === "string") return value.text;
    if ("error" in value) return null;
  }
  return null;
}

export async function readWorkbookSheets(bytes: ArrayBuffer): Promise<Sheet[]> {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(Buffer.from(bytes) as never);
  return workbook.worksheets.map(worksheet => {
    const rows: Cell[][] = [];
    const last = Math.min(worksheet.rowCount, MAX_SHEET_ROWS);
    for (let r = 1; r <= last; r += 1) {
      const row = worksheet.getRow(r);
      const cells: Cell[] = [];
      const width = Math.min(row.cellCount, MAX_COLUMNS);
      for (let c = 1; c <= width; c += 1) cells.push(plain(row.getCell(c).value));
      rows.push(cells);
    }
    return { name: worksheet.name, rows };
  });
}
