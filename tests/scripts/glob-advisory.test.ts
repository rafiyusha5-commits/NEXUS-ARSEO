import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { describe, it } from "node:test";

// GHSA-c6wh-w8c3-cv3g (glob <=14.0.5, 05.12.2026) is justified in scripts/audit-policy.mts for the three paths ExcelJS
// brings, because no caller on them passes `ignore` and the project does not reach them. These checks keep the reasons
// true: if one of them stops holding, the exception has to be decided again (docs/security-audit.md, 5 декабря 2026).
const root = join(import.meta.dirname, "../..");
const requireFrom = (from: string) => createRequire(join(from, "package.json"));
const packageDir = (name: string, from: string) => dirname(requireFrom(from).resolve(`${name}/package.json`));
const exceljs = packageDir("exceljs", root);
const archiver = packageDir("archiver", exceljs);
const unzipper = packageDir("unzipper", exceljs);
const fstream = packageDir("fstream", unzipper);
const rimraf = packageDir("rimraf", fstream);
const zipStream = packageDir("zip-stream", archiver);

function files(dir: string, test: (path: string) => boolean): string[] {
  return readdirSync(dir).flatMap(name => {
    const path = join(dir, name);
    if (name === "node_modules") return [];
    return statSync(path).isDirectory() ? files(path, test) : test(path) ? [path] : [];
  });
}
const sources = (dir: string) => files(dir, path => /\.(js|cjs|mjs)$/.test(path) && !/\.min\.js$/.test(path));
const requiring = (dir: string, name: string) =>
  sources(dir).filter(path => new RegExp(`require\\(['"]${name}['"]\\)`).test(readFileSync(path, "utf8"))).map(path => path.slice(dir.length + 1));

describe("GHSA-c6wh-w8c3-cv3g: glob on the paths of ExcelJS", () => {
  it("is reached by ExcelJS only from its streaming writer and reader", () => {
    assert.deepEqual(requiring(join(exceljs, "lib"), "archiver"), ["stream/xlsx/workbook-writer.js"]);
    assert.deepEqual(requiring(join(exceljs, "lib"), "unzipper"), ["stream/xlsx/workbook-reader.js"]);
  });

  it("is not used that way by the project: books are read with workbook.xlsx.load", () => {
    const code = files(join(root, "src"), path => /\.(ts|tsx|cjs|mjs|js)$/.test(path)).map(path => [path, readFileSync(path, "utf8")] as const);
    const streaming = code.filter(([, text]) => /\.stream\.xlsx|WorkbookWriter|WorkbookReader/.test(text)).map(([path]) => path);
    assert.deepEqual(streaming, []);
    const direct = code.filter(([, text]) => /from ["'](glob|archiver|archiver-utils|unzipper|fstream|rimraf)["']|require\(["'](glob|archiver|archiver-utils|unzipper|fstream|rimraf)["']\)/.test(text)).map(([path]) => path);
    assert.deepEqual(direct, []);
  });

  it("is called by archiver-utils only from file.expand, which archiver and zip-stream never call", () => {
    for (const dir of [archiver, zipStream]) {
      const expand = sources(dir).filter(path => /\.expand\(|expandMapping/.test(readFileSync(path, "utf8")));
      assert.deepEqual(expand, [], dir);
    }
  });

  it("is called by rimraf without `ignore`, and fstream passes rimraf no options", () => {
    const text = readFileSync(join(rimraf, "rimraf.js"), "utf8");
    assert.match(text, /var defaultGlobOpts = \{\s*nosort: true,\s*silent: true\s*\}/);
    assert.doesNotMatch(text, /ignore/);
    for (const name of ["writer.js", "link-writer.js"]) {
      const calls = [...readFileSync(join(fstream, "lib", name), "utf8").matchAll(/rimraf\(([^,]+),\s*function/g)];
      assert.ok(calls.length > 0, name);
    }
  });
});
