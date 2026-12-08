import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { Readable } from "node:stream";
import { describe, it } from "node:test";

// GHSA-2756-j7rr-9464 (unzipper <=0.12.3, Zip Slip when extracting to disk, 08.12.2026): exceljs@4.4.0 asks for
// unzipper ^0.10.11, so pnpm-workspace.yaml overrides it to ^0.12.4. ExcelJS uses unzipper only in its streaming
// WorkbookReader (unzipper.Parse), which the project does not call; these checks keep the fix in place and show that the
// reader still works with the newer unzipper (docs/security-audit.md, 8 декабря 2026).
const root = join(import.meta.dirname, "../..");
const requireFrom = (from: string) => createRequire(join(from, "package.json"));
const exceljsDir = dirname(requireFrom(root).resolve("exceljs/package.json"));
const unzipperDir = dirname(requireFrom(exceljsDir).resolve("unzipper/package.json"));
const version = (dir: string) => (JSON.parse(readFileSync(join(dir, "package.json"), "utf8")) as { version: string }).version;
const atLeast = (actual: string, minimum: string) => {
  const [a, b] = [actual, minimum].map(value => value.split(".").map(Number));
  for (let index = 0; index < 3; index++) if (a[index] !== b[index]) return a[index] > b[index];
  return true;
};

describe("GHSA-2756-j7rr-9464: unzipper under ExcelJS", () => {
  it("is the fixed version, held by the override", () => {
    assert.ok(atLeast(version(unzipperDir), "0.12.4"), `unzipper ${version(unzipperDir)}`);
    assert.match(readFileSync(join(root, "pnpm-workspace.yaml"), "utf8"), /^ {2}unzipper: \^0\.12\.4$/m);
  });

  it("is used by ExcelJS only through Parse in the streaming reader, an API unzipper 0.12 still has", () => {
    const reader = readFileSync(join(exceljsDir, "lib/stream/xlsx/workbook-reader.js"), "utf8");
    assert.deepEqual([...reader.matchAll(/unzip\.(\w+)/g)].map(match => match[1]), ["Parse"]);
    assert.equal(typeof (requireFrom(exceljsDir)("unzipper") as { Parse?: unknown }).Parse, "function");
  });

  it("still lets the streaming reader read a book written by ExcelJS", async () => {
    const ExcelJS = requireFrom(root)("exceljs") as typeof import("exceljs");
    const book = new ExcelJS.Workbook();
    const sheet = book.addWorksheet("Лист");
    sheet.addRow(["Товар", "Штук"]);
    sheet.addRow(["Шоколад", 12]);
    const buffer = Buffer.from(await book.xlsx.writeBuffer());
    const rows: unknown[][] = [];
    const reader = new ExcelJS.stream.xlsx.WorkbookReader(Readable.from(buffer), { sharedStrings: "cache", worksheets: "emit" });
    for await (const worksheet of reader) {
      for await (const row of worksheet) rows.push((row.values as unknown[]).slice(1));
    }
    assert.deepEqual(rows, [["Товар", "Штук"], ["Шоколад", 12]]);
  });
});
