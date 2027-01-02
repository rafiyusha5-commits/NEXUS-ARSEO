import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { codeVariants, isOrderCode, sameCode } from "../../src/lib/shipments/code-search.ts";
import { amountsByCurrency } from "../../src/lib/shipments/line-amounts.ts";

// 02.01.2027: a dictated or typed code was found only when written exactly as in Nexus. All codes are invented.
describe("codes as people say and type them", () => {
  it("finds the stored code from every usual spelling", () => {
    for (const asked of ["AB-12", "AB 12", "AB12", "ab12", "AB тире 12", "АБ-12", "ав 12", "AB–12"]) {
      assert.ok(codeVariants(asked).some(variant => "AB-12".toLowerCase() === variant.toLowerCase()), asked);
      assert.ok(sameCode(asked, "AB-12"), asked);
    }
    assert.ok(codeVariants("IMP 2026 0041").includes("IMP-2026-0041"));
    assert.ok(codeVariants("ГОР 7").includes("GOR-7"));
  });

  it("leaves words, names and articles of another shape as they are", () => {
    for (const text of ["Шоколад", "зимняя акция 2026", "100200", "", "Бренд"]) assert.deepEqual(codeVariants(text), [text]);
  });

  it("does not take one code for another", () => {
    for (const [asked, code] of [["AB-1", "AB-12"], ["AB-12", "AB-1"], ["AB-12", "CAB-12"], ["AB-12", "AB-13"]]) assert.ok(!sameCode(asked, code), `${asked} / ${code}`);
    assert.ok(sameCode("AB-12", "AB-12 Бренд"));
  });

  it("knows an order to a supplier from the numbers Nexus gives", () => {
    for (const code of ["AB-12", "Cd 7", "AB тире 12", "АБ12"]) assert.ok(isOrderCode(code), code);
    for (const number of ["SO-2026-900123", "IMP-2026-0041", "Бренд", "12", "AB-12345"]) assert.ok(!isOrderCode(number), number);
  });

  it("never adds two currencies together and leaves a line without a price out", () => {
    const totals = amountsByCurrency([{ price: "1.5", quantity: 10, currency: null }, { price: 2, quantity: "5", currency: "EUR" }, { price: 3, quantity: 1, currency: "USD" }, { price: null, quantity: 9, currency: "EUR" }], "EUR");
    assert.deepEqual([...totals], [["EUR", 25], ["USD", 3]]);
  });
});
