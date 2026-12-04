import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { matchPreset, periodPresets } from "../../src/lib/ui/periods.ts";

// The quick periods of a report (owner decision of 01.12.2026, variant B).
describe("quick periods", () => {
  it("this month, last month, the quarter and the year so far end today; last month is whole", () => {
    assert.deepEqual(periodPresets("2026-12-01").map(({ key, from, to }) => [key, from, to]), [
      ["month", "2026-12-01", "2026-12-01"], ["last-month", "2026-11-01", "2026-11-30"], ["quarter", "2026-10-01", "2026-12-01"], ["year", "2026-01-01", "2026-12-01"]]);
  });
  it("crosses the year in January and knows a leap February", () => {
    assert.deepEqual(periodPresets("2027-01-15")[1], { key: "last-month", label: "Прошлый месяц", from: "2026-12-01", to: "2026-12-31" });
    assert.equal(periodPresets("2028-03-10")[1].to, "2028-02-29");
    assert.equal(periodPresets("2027-03-10")[1].to, "2027-02-28");
    assert.equal(periodPresets("2027-05-20")[2].from, "2027-04-01");
  });
  it("names the quick period a range is, the first that fits; a range of one's own is none", () => {
    assert.equal(matchPreset("2026-11-01", "2026-11-30", "2026-12-01"), "last-month");
    assert.equal(matchPreset("2026-12-01", "2026-12-01", "2026-12-01"), "month");
    assert.equal(matchPreset("2026-11-02", "2026-11-30", "2026-12-01"), null);
  });
});
