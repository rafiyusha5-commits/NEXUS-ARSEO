import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, relative, sep } from "node:path";
import { describe, it } from "node:test";

// GHSA-2756-j7rr-9464 (unzipper <=0.12.3, Zip Slip, 08.12.2026) is justified in scripts/audit-policy.mts for the one path
// ExcelJS brings: only extraction to disk is vulnerable, ExcelJS only parses a stream, and the project does not reach
// even that. These checks keep the reasons true (docs/security-audit.md, 8 декабря 2026).
const root = join(import.meta.dirname, "../..");
const packageDir = (name: string, from: string) => dirname(createRequire(join(from, "package.json")).resolve(`${name}/package.json`));
const exceljs = packageDir("exceljs", root);
const unzipper = packageDir("unzipper", exceljs);

function files(dir: string, test: (path: string) => boolean): string[] {
  return readdirSync(dir).flatMap(name => {
    const path = join(dir, name);
    if (name === "node_modules") return [];
    return statSync(path).isDirectory() ? files(path, test) : test(path) ? [path] : [];
  });
}
const rel = (from: string, path: string) => relative(from, path).split(sep).join("/");

describe("GHSA-2756-j7rr-9464: unzipper on the path of ExcelJS", () => {
  it("has the vulnerable path check only in extraction to disk: Extract and Open….extract", () => {
    const checks = files(join(unzipper, "lib"), path => path.endsWith(".js"))
      .filter(path => /indexOf\(opts\.path\)/.test(readFileSync(path, "utf8"))).map(path => rel(unzipper, path));
    assert.deepEqual(checks.sort(), ["lib/Open/directory.js", "lib/extract.js"]);
  });

  it("is used by ExcelJS only to parse a stream in its streaming reader, never to extract", () => {
    const lib = join(exceljs, "lib");
    const users = files(lib, path => path.endsWith(".js")).filter(path => /require\(['"]unzipper['"]\)/.test(readFileSync(path, "utf8")));
    assert.deepEqual(users.map(path => rel(lib, path)), ["stream/xlsx/workbook-reader.js"]);
    const text = readFileSync(users[0], "utf8");
    assert.match(text, /unzip\.Parse\(/);
    assert.doesNotMatch(text, /\.Extract\b|\.Open\b|extract\(/);
  });

  it("is not reached by the project: no streaming reader and no direct use of unzipper", () => {
    const code = files(join(root, "src"), path => /\.(ts|tsx|cjs|mjs|js)$/.test(path)).map(path => [path, readFileSync(path, "utf8")] as const);
    assert.deepEqual(code.filter(([, text]) => /\.stream\.xlsx|WorkbookReader/.test(text)).map(([path]) => path), []);
    assert.deepEqual(code.filter(([, text]) => /from ["']unzipper["']|require\(["']unzipper["']\)/.test(text)).map(([path]) => path), []);
  });
});
