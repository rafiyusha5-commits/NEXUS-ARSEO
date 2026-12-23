import assert from "node:assert/strict";
import test from "node:test";
import { countFilters, findInList, pickAddress, readPick, searchText } from "../../src/lib/ui/list-search.ts";

const filters = [{ code: "expired", label: "Просрочено" }, { code: "blocked", label: "Заблокировано" }];
const rows = [
  { id: "1", text: searchText("EX-103", { ru: "Печенье овсяное", en: "Oat biscuit" }, "LOT-1003", null, "ALA", "31.05.2027"), keys: ["expired"] },
  { id: "2", text: searchText("EX-107", { ru: "Мёд липовый" }, "LOT-1030", undefined, "AKT", "05.03.2027"), keys: ["normal"] },
  { id: "3", text: searchText("EX-110", { ru: "Орехи" }, "LOT-31052027", "ALA", "01.01.2027") },
];
const ids = (query: string, filter: string | null = null) => findInList(rows, { query, filter }).map(row => row.id).join("");

test("words in any order, letters of any case, «ё» as «е», every language of the name", () => {
  assert.equal(ids(""), "123"); assert.equal(ids("  "), "123");
  assert.equal(ids("овсяное ex"), "1"); assert.equal(ids("МЕД"), "2"); assert.equal(ids("oat"), "1"); assert.equal(ids("ala"), "13");
  assert.equal(ids("орехи akt"), "");
});
test("a number or a date typed in one piece is searched as a whole", () => {
  assert.equal(ids("ex-103"), "1"); assert.equal(ids("ex 103"), "12");
  assert.equal(ids("31.05.2027"), "1"); assert.equal(ids("05.2027"), "1");
  assert.equal(ids("-"), "123");
});
test("a filter narrows the search; filters without rows are hidden, the pressed one stays", () => {
  assert.equal(ids("", "expired"), "1"); assert.equal(ids("мед", "expired"), "");
  assert.deepEqual(countFilters(rows, filters, null).map(item => [item.code, item.count]), [["expired", 1]]);
  assert.deepEqual(countFilters(rows, filters, "blocked").map(item => [item.code, item.count]), [["expired", 1], ["blocked", 0]]);
});
test("the address keeps the search and the other parameters, not the page of the former list", () => {
  assert.equal(pickAddress("/inventory", "?page=2&tab=main", { query: "мёд 5%", filter: "expired" }), "/inventory?tab=main&q=%D0%BC%D1%91%D0%B4+5%25&filter=expired");
  assert.equal(pickAddress("/inventory", "?q=1&filter=expired", { query: "  ", filter: null }), "/inventory");
  assert.deepEqual(readPick("?q=%D0%BC%D1%91%D0%B4+5%25&filter=expired", filters), { query: "мёд 5%", filter: "expired" });
  assert.deepEqual(readPick("?filter=__proto__", filters), { query: "", filter: null });
  assert.equal(readPick(`?q=${"x".repeat(500)}`, filters).query.length, 200);
});
test("the text to search in skips what is empty", () => assert.equal(searchText("A", null, undefined, { ru: "Б", kk: null }, 7, ["В"]), "A Б 7 В"));
