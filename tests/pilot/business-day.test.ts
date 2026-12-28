import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { waitForWholeBusinessDay } from "./business-day.mjs";

// CI of 28.12.2026: the browser scenario saved a calculation at 23:59:52 in Almaty and asked for its file at 00:00:00.
// Nexus refused it, as it must on a new business day, and the job was red on a change that had nothing to do with it.
async function waited(now: string, minutes: number) {
  const waits: number[] = [];
  await waitForWholeBusinessDay(minutes, { now: () => new Date(now), wait: async (ms: number) => { waits.push(ms); }, log() {} });
  return waits;
}

describe("a browser scenario stays within one business day of Almaty", () => {
  it("starts at once when the day is long enough", async () => {
    assert.deepEqual(await waited("2026-12-28T18:53:59Z", 6), []);
    assert.deepEqual(await waited("2026-12-28T19:00:00Z", 6), []);
  });

  it("starts after midnight in Almaty when the day would end during the scenario", async () => {
    // 23:57:35 in Almaty: the start of the failed run. One second past midnight, so that no clock still shows the old day.
    assert.deepEqual(await waited("2026-12-28T18:57:35Z", 6), [146_000]);
    assert.deepEqual(await waited("2026-12-28T18:59:59.500Z", 6), [1_500]);
  });

  it("follows Almaty, not the day of the server", async () => {
    assert.deepEqual(await waited("2026-12-28T23:58:00Z", 6), []);
  });
});
