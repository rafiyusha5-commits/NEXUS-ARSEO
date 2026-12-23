import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { commonStart, findPrices, groupOf, priceColumns, priceGroups, priceHref, priceText, priceTypeTitle, productCount, type PriceLine, type PriceType } from "../../src/lib/sales/price-groups.ts";
import { currencySign, dayText } from "../../src/lib/ui/format.ts";

const type = (code: string, name: string, part: Partial<PriceType> = {}): PriceType => ({ id: `id-${code}`, code, name, market: "KZ", currency: "KZT", vat_included: true, payment_terms: null, is_reference: false, from_sheet: true, ...part });
const types = [
  type("kz_prepayment", "Казахстан, предоплата"), type("kz_consignment", "Казахстан, консигнация"),
  type("export_kg", "Экспорт в Кыргызстан", { market: "KG", currency: "EUR", vat_included: false }), type("kz_rrp", "РРЦ, справочно", { is_reference: true }),
];
const price = (value: string, valid_from = "2026-11-20", origin: "calculator" | "manual" = "calculator") => ({ price: value, origin, valid_from, reason: null });
const line = (sku: string, name: string, brand: string | null, prices: PriceLine["prices"] = {}, brand_known = true): PriceLine => ({ id: `p-${sku}`, sku, name, brand, brand_known, prices });
const lines = [
  line("001007", "Вафли сливочные 200 г", "Бета", { kz_prepayment: price("740"), export_kg: price("1.3214"), kz_rrp: price("925") }),
  line("1001", "Печенье овсяное 120 г", "Альфа", { kz_prepayment: price("620", "2026-12-01", "manual") }),
  line("1002", "Печенье с клюквой", " альфа ", { kz_prepayment: price("980"), kz_rrp: price("1225") }),
  line("1040", "Набор ёлочный", null, { kz_prepayment: price("300") }, false),
  line("1050", "Крекер", "Гамма", { kz_prepayment: price("150") }, false),
];

const spaces = (text: string) => text.replace(/\s/g, " ");

describe("price list by brands", () => {
  it("puts products of one brand together, whatever its spelling, and those without a brand last", () => {
    const groups = priceGroups(lines);
    assert.deepEqual(groups.map(group => [group.name, group.lines.map(item => item.sku)]), [["Альфа", ["1001", "1002"]], ["Бета", ["001007"]], ["Гамма", ["1050"]], ["Бренд не указан", ["1040"]]]);
    assert.deepEqual(groups.map(group => group.unknown), [false, false, true, false], "a missing brand is not a brand missing from the reference book");
    assert.equal(groupOf(lines, "p-1002"), groups[0].key);
    assert.equal(groupOf(lines, "p-1040"), "", "without a brand is a group too");
    assert.equal(groupOf(lines, "p-none"), null);
    assert.equal(groupOf(lines, null), null);
  });

  it("finds by a part of the article, by words of the name in any order, by brand", () => {
    const found = (query: string) => findPrices(lines, query).map(item => item.sku);
    assert.deepEqual(found("1007"), ["001007"]);
    assert.deepEqual(found("120 печенье"), ["1001"]);
    assert.deepEqual(found("елочный"), ["1040"]);
    assert.deepEqual(found("БЕТА"), ["001007"]);
    assert.deepEqual(found("шоколад"), []);
    assert.equal(found("  ").length, lines.length);
  });

  it("shows only types of price that somebody has, with short titles", () => {
    assert.deepEqual(priceColumns(types, lines).map(({ code, label, note, whole }) => [code, label, spaces(note), whole]), [
      ["kz_prepayment", "Предоплата", "Казахстан, ₸ с НДС", true], ["export_kg", "Экспорт в Кыргызстан", "€ без НДС", false], ["kz_rrp", "РРЦ", "₸ справочно", true]]);
    const title = (item: PriceType) => { const { label, note } = priceTypeTitle(item); return { label, note: spaces(note) }; };
    assert.deepEqual(title(types[1]), { label: "Консигнация", note: "Казахстан, ₸ с НДС" });
    assert.deepEqual(title(type("x", "Казахстан", { currency: "GBP" })), { label: "Казахстан", note: "GBP с НДС" });
  });

  it("writes the common date once: the one most prices start from, the later of two equal", () => {
    assert.equal(commonStart(lines), "2026-11-20");
    assert.equal(commonStart([line("1", "а", null, { a: price("1", "2026-10-01"), b: price("1", "2026-12-01") })]), "2026-12-01");
    assert.equal(commonStart([]), null);
    assert.equal(dayText("2026-11-20"), "20.11.2026");
    assert.deepEqual([currencySign("KZT"), currencySign("GBP")], ["₸", "GBP"]);
  });

  it("writes prices without empty kopecks in a column of whole numbers and in full elsewhere", () => {
    assert.equal(spaces(priceText("1604", true)), "1 604");
    assert.equal(spaces(priceText("1604")), "1 604,00");
    assert.equal(priceText("1.3214"), "1,3214");
    assert.equal(priceText(null), "—");
  });

  it("keeps the chosen date in the address of a product", () => {
    assert.equal(priceHref(null), "/sales/prices");
    assert.equal(priceHref(null, "p1"), "/sales/prices?product=p1");
    assert.equal(priceHref("2026-10-01", "p1"), "/sales/prices?product=p1&date=2026-10-01");
    assert.equal(priceHref("2026-10-01"), "/sales/prices?date=2026-10-01");
    assert.deepEqual([1, 2, 5, 11, 21, 60].map(productCount), ["1 товар", "2 товара", "5 товаров", "11 товаров", "21 товар", "60 товаров"]);
  });
});
