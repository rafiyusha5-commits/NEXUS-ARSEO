import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { byImportance, currencyName, daysToLoad, describeRates, latestOfficialDay, latestRate, officialRates, rateDays, rateOn, rateScale, rateText, ratesOfPeriod, recalculate, typedSum, type Rate } from "../../src/lib/finance/rates.ts";

const rate = (code: string, day: string, value: number, bank = false): Rate => ({ code, day, rate: value, bank });
const rates = [rate("EUR", "2026-12-23", 496.52), rate("EUR", "2026-12-22", 496.42), rate("EUR", "2026-12-17", 505.4, true), rate("EUR", "2026-12-17", 502.12), rate("EUR", "2026-12-01", 495), rate("RUB", "2026-12-23", 5.61)];
const plain = (text: string | null) => text?.replace(/[\u00a0\u202f]/g, " ");

describe("exchange rates of the finance screen", () => {
  it("takes the rate the database takes: the last one not later than the date, a bank's first on the same day", () => {
    assert.equal(rateOn(rates, "EUR", "2026-12-23")?.rate, 496.52);
    assert.equal(rateOn(rates, "EUR", "2026-12-17")?.rate, 505.4);
    assert.equal(rateOn([...rates].reverse(), "EUR", "2026-12-17")?.rate, 505.4, "whatever the order of the rows");
    assert.equal(rateOn(rates, "EUR", "2026-12-20")?.rate, 505.4, "a bank's rate serves until the next one, as in the database");
    assert.equal(rateOn(rates, "EUR", "2026-11-30"), null);
    assert.equal(rateOn(rates, "USD", "2026-12-23"), null);
  });

  it("shows the official rate and its change since the one before, never the bank's", () => {
    assert.deepEqual(latestRate(rates, "EUR"), { rate: 496.52, day: "2026-12-23", change: { by: 0.1, since: "2026-12-22" } });
    assert.deepEqual(latestRate(rates, "RUB"), { rate: 5.61, day: "2026-12-23", change: null });
    assert.equal(latestRate(rates, "USD"), null);
    assert.equal(latestOfficialDay([rate("EUR", "2026-12-24", 505, true), ...rates]), "2026-12-23");
    assert.equal(latestOfficialDay([]), null);
    assert.deepEqual(officialRates(rates, "EUR").map(item => item.day), ["2026-12-01", "2026-12-17", "2026-12-22", "2026-12-23"]);
  });

  it("keeps the period to its days, today included", () => {
    assert.deepEqual(ratesOfPeriod(rates, "EUR", 7, "2026-12-23").map(item => item.day), ["2026-12-17", "2026-12-22", "2026-12-23"]);
    assert.deepEqual(ratesOfPeriod(rates, "EUR", 6, "2026-12-23").map(item => item.day), ["2026-12-22", "2026-12-23"]);
  });

  it("says what the chart shows, with a sum", () => {
    assert.equal(plain(describeRates([rate("EUR", "2026-11-24", 499), rate("EUR", "2026-12-23", 496.52)])), "За 30 дней евро подешевел на 0,5 %. Оплата 10 000 € сейчас стоит примерно на 25 000 ₸ меньше.");
    assert.equal(plain(describeRates([rate("RUB", "2026-12-21", 5.5), rate("RUB", "2026-12-23", 5.61)])), "За 3 дня рубль подорожал на 2,0 %. Оплата 1 000 000 ₽ сейчас стоит примерно на 110 000 ₸ больше.");
    assert.equal(plain(describeRates([rate("EUR", "2026-12-22", 500), rate("EUR", "2026-12-23", 500.1)])), "За 2 дня евро почти не изменился.");
    assert.equal(describeRates([rate("EUR", "2026-12-23", 500)]), null);
    assert.equal(describeRates([]), null);
  });

  it("puts round marks around every value", () => {
    assert.deepEqual(rateScale([493.2, 510.1]), { from: 490, to: 515, marks: [490, 495, 500, 505, 510, 515], digits: 0 });
    assert.deepEqual(rateScale([5.36, 5.67]).marks, [5.3, 5.4, 5.5, 5.6, 5.7]);
    for (const values of [[0.0123, 0.0125], [5.61], [496.52, 496.52], [100, 200], [499.99, 500.01]]) {
      const scale = rateScale(values);
      assert.ok(scale.from <= Math.min(...values) && scale.to >= Math.max(...values) && scale.to > scale.from, `${values}: ${JSON.stringify(scale)}`);
      assert.ok(scale.marks.length >= 2 && scale.marks.length <= 6, `${values}: ${scale.marks}`);
      assert.equal(new Set(scale.marks.map(mark => mark.toFixed(scale.digits))).size, scale.marks.length, "every mark reads differently");
    }
  });

  it("offers for loading the days that are missing", () => {
    const today = "2026-12-23";
    assert.deepEqual(daysToLoad([], "EUR", today, today), { from: "2026-11-23", to: today, needed: true });
    assert.deepEqual(daysToLoad(rates, "EUR", today, today), { from: "2026-10-31", to: "2026-11-30", needed: false }, "the month before the history");
    assert.deepEqual(daysToLoad(rates, "EUR", "2026-09-01", today), { from: "2026-08-26", to: "2026-09-01", needed: true }, "the day of an expense without a rate");
    assert.deepEqual(daysToLoad([rate("EUR", "2026-12-19", 500), rate("EUR", "2026-12-23", 505, true)], "EUR", today, today), { from: "2026-12-20", to: today, needed: true }, "a bank's rate does not hide the stopped load");
    assert.deepEqual(daysToLoad([rate("EUR", "2026-12-20", 500)], "EUR", today, today).needed, false, "a long weekend is not a stop");
    assert.deepEqual(daysToLoad([rate("EUR", "2026-06-01", 500)], "EUR", today, today), { from: "2026-11-23", to: today, needed: true }, "a month at most");
  });

  it("lays the rates out by day, the bank's beside the official", () => {
    const days = rateDays(rates);
    assert.deepEqual(days.map(item => item.day), ["2026-12-23", "2026-12-22", "2026-12-17", "2026-12-01"]);
    assert.deepEqual(days[0], { day: "2026-12-23", official: { EUR: 496.52, RUB: 5.61 }, bank: {} });
    assert.deepEqual(days[2], { day: "2026-12-17", official: { EUR: 502.12 }, bank: { EUR: 505.4 } });
  });

  it("recalculates a sum both ways, to hundredths", () => {
    assert.equal(recalculate(rates, 5200, "EUR", true, "2026-12-23")?.sum, 2581904);
    assert.equal(recalculate(rates, 5200, "EUR", true, "2026-12-17")?.sum, 2628080);
    assert.equal(recalculate(rates, 1_000_000, "EUR", false, "2026-12-23")?.sum, 2014.02);
    assert.equal(recalculate([rate("EUR", "2026-12-23", 1.005)], 1, "EUR", true, "2026-12-23")?.sum, 1.01, "half a hundredth goes up, as in the database");
    assert.equal(recalculate(rates, 5200, "EUR", true, "2026-01-01"), null);
  });

  it("reads a sum as it is typed", () => {
    assert.equal(typedSum("5 200"), 5200); assert.equal(typedSum("5\u00a0200,50"), 5200.5); assert.equal(typedSum("12."), 12);
    for (const text of ["", "0", "-5", "1e9", "abc", "1,2,3"]) assert.equal(typedSum(text), null, text);
  });

  it("names currencies and writes rates", () => {
    assert.deepEqual(["RUB", "CNY", "EUR", "USD"].sort(byImportance), ["EUR", "USD", "RUB", "CNY"]);
    assert.equal(currencyName("EUR"), "Евро"); assert.equal(currencyName("CHF"), "CHF");
    assert.equal(rateText(496.5), "496,50"); assert.equal(rateText(0.0123), "0,0123");
  });
});
