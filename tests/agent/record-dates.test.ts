import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { runAgent } from "../../src/lib/agent/runner.ts";
import { recordDateText } from "../../src/lib/agent/time.ts";
import { TOOL_BY_NAME } from "../../src/lib/agent/tools.ts";
import { FakeLedger, ScriptedProvider, SECRET_VALUES, SHIPMENT_ID, TEST_LIMITS, TEST_PRICING, USER_ID, fakeData, finalAnswer, permissionsOf, toolCall } from "./fakes.ts";

// 02.01.2027: the assistant answered «Дата продажи: [текст скрыт: возможны персональные данные]». The database writes a date
// as 2026-11-05, and the masking read it as eight digits in a row. All values are invented.
const ctx = (data: ReturnType<typeof fakeData>) => ({ userId: USER_ID, signal: new AbortController().signal, data });

describe("dates of the records in the assistant's answers", () => {
  it("writes a date and a moment of the database as on the screens, in Kazakhstan time", () => {
    assert.equal(recordDateText("2026-11-05"), "05.11.2026");
    assert.equal(recordDateText("2028-02-29"), "29.02.2028");
    assert.equal(recordDateText("2026-11-05T08:00:00+00:00"), "05.11.2026, 13:00");
    assert.equal(recordDateText("2026-11-05T20:30:15.123456+00:00"), "06.11.2026, 01:30", "the next day in Kazakhstan");
    assert.equal(recordDateText("2026-11-05T08:00:00Z"), "05.11.2026, 13:00");
  });

  it("takes nothing else for a date", () => {
    for (const value of ["", "2026-13-05", "2026-02-30", "2026-11-5", "20261105", "1985-04-12", "2026-11-05 045678912", "045678912 2026-11-05", "2026-11-05-678",
      "2026-11-05T25:00:00Z", "2026-11-05T08:00:00", "2026-11-05T08:00:00Z 87015554433", "SO-2026-900123", "900101300123", "+7 701 555 44 33", "N12345678"]) {
      assert.equal(recordDateText(value), null, value);
    }
  });

  it("shows the dates of an order; a personal number in its note stays hidden", async () => {
    const order = { id: SHIPMENT_ID, sale_number: "SO-2026-900123", status: "shipped", sale_date: "2026-11-05", planned_shipment_date: "2026-11-06", shipped_at: "2026-11-06T08:00:00+00:00",
      notes: `2026-11-05 водитель ${SECRET_VALUES.driverDocument}` };
    const provider = new ScriptedProvider([toolCall("c", "get_system_record", { section: "sales", record_id: SHIPMENT_ID }), finalAnswer({ facts: [{ call: "c", row: 0, fields: ["record_details"] }], commentary: [], limitations: [] })]);
    const result = await runAgent("Что с заказом SO-2026-900123?", { channel: "web", userId: USER_ID, provider, ledger: new FakeLedger(), permissions: permissionsOf(["agent.use", "sales.view"]), limits: TEST_LIMITS, pricing: TEST_PRICING,
      data: fakeData({ async readSystem() { return { rows: [order], total: 1 }; } }) });
    assert.ok(result.ok, JSON.stringify(result));
    const shown = String(result.answer.facts[0].values[0].value);
    assert.match(shown, /05\.11\.2026/);
    assert.match(shown, /06\.11\.2026/);
    assert.equal(shown.match(/текст скрыт/g)?.length ?? 0, 1, `only the note is hidden: ${shown}`);
    assert.ok(!(provider.seen() + JSON.stringify(result)).includes(SECRET_VALUES.driverDocument), "the ID card number reaches neither the model nor the answer");
  });

  it("shows the dates of a report, alone and in a list", async () => {
    const value = { rows: [{ customer: "Сеть Б", oldest_due: "2026-11-09", days: ["2026-11-09", "2026-11-10"], opened_at: "2026-11-09T04:15:00+00:00", document: SECRET_VALUES.driverDocument }] };
    const result = await TOOL_BY_NAME.get("get_report")!.run(ctx({ ...fakeData(), async readReport() { return value; } }), { report: "receivables" });
    const shown = String(result.rows[0].values.record_details);
    assert.match(shown, /oldest_due: 09\.11\.2026\ndays: 09\.11\.2026, 10\.11\.2026\nopened_at: 09\.11\.2026, 09:15/);
    assert.ok(!shown.includes(SECRET_VALUES.driverDocument));
  });

  it("shows a date of the calculator and hides a number in the next column", async () => {
    const row = { product_id: SHIPMENT_ID, source_key: "calc", catalog_data: { valid: "2026-11-05", note: "045678912" }, source_columns: [
      { key: "valid", field_ru: "Действует с", visibility: "catalog" }, { key: "note", field_ru: "Пометка", visibility: "catalog" }] };
    const result = await TOOL_BY_NAME.get("get_system_record")!.run(ctx(fakeData({ async readSystem() { return { rows: [row], total: 1 }; } })), { section: "calculator", record_id: SHIPMENT_ID });
    const shown = String(result.rows[0].values.record_details);
    assert.match(shown, /Действует с: 05\.11\.2026/);
    assert.doesNotMatch(shown, /045678912/);
  });
});
