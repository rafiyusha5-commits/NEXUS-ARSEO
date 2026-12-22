import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { test } from "node:test";
import { createElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";

// The compact «Документы» tab (owner request 16.12.2026): a block folds into one line, blocks of the tab open one at a
// time, and on other pages (no fold) the block is shown as before.
const nativeRequire = createRequire(import.meta.url);
function load(relative: string): Record<string, unknown> {
  const code = ts.transpileModule(readFileSync(new URL(relative, import.meta.url), "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
  }).outputText;
  const mod = { exports: {} };
  new Function("require", "module", "exports", code)((id: string) => id === "@/components/fold" ? load("../../src/components/fold.tsx") : nativeRequire(id), mod, mod.exports);
  return mod.exports;
}
const { TabFold, SHIPMENT_DOCUMENTS_GROUP } = load("../../src/components/documents/tab-fold.tsx") as {
  TabFold: (props: { fold: { open: boolean } | undefined; id: string; title: string; summary?: string; children: ReactNode }) => ReactNode;
  SHIPMENT_DOCUMENTS_GROUP: string;
};
const render = (fold: { open: boolean } | undefined) => renderToStaticMarkup(TabFold({
  fold, id: "shipdocs.check", title: "Агент «Сверка»", summary: "ошибок 3", children: createElement("section", { id: "document-check" }, "findings"),
}) as ReactElement);

test("without a fold the block is shown as before", () => {
  assert.equal(render(undefined), '<section id="document-check">findings</section>');
});

test("on the tab the block is one line in a group that opens one block at a time", () => {
  const folded = render({ open: false });
  assert.match(folded, /^<details class="panel fold fold-flat fold-tab" data-fold="shipdocs\.check" data-fold-default="0" name="shipdocs">/);
  assert.equal(SHIPMENT_DOCUMENTS_GROUP, "shipdocs");
  assert.match(folded, /Агент «Сверка»/);
  assert.match(folded, /ошибок 3/);
  assert.match(folded, /<section id="document-check">findings<\/section>/);
  assert.doesNotMatch(folded, / open=""/);
  assert.match(render({ open: true }), /<details [^>]* open=""/);
});
