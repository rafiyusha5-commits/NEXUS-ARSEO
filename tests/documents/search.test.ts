import assert from "node:assert/strict";
import test from "node:test";
import { matchesSearch, normalizeSearch } from "../../src/lib/documents/search.ts";

// Search of the «Документы» tab (owner request 13.12.2026). Synthetic names only.
test("separators, case and «ё» do not matter", () => {
  assert.equal(normalizeSearch("Инвойс_№AB-12.pdf"), "инвойс ab 12 pdf");
  assert.equal(normalizeSearch("  Ёмкость  "), "емкость");
  assert.equal(matchesSearch("Инвойс_№AB-12.pdf", "инвойс ab 12"), true);
  assert.equal(matchesSearch("CMR Машина 1", "cmr"), true);
});

test("every word of the query must be found, in any order", () => {
  assert.equal(matchesSearch("Упаковочный лист · Cd-12 · 1 машина", "лист cd"), true);
  assert.equal(matchesSearch("Упаковочный лист · Cd-12", "лист инвойс"), false);
});

test("an empty query shows everything", () => {
  assert.equal(matchesSearch("что угодно", ""), true);
  assert.equal(matchesSearch("что угодно", "  ,. "), true);
});
