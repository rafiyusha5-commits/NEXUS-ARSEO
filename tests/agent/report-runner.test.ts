import assert from "node:assert/strict";
import { it } from "node:test";
import { SYSTEM_BY_KEY } from "../../src/lib/agent/system-registry.ts";
import { runAgent } from "../../src/lib/agent/runner.ts";
import { FakeLedger, ScriptedProvider, fakeData, toolCall, finalAnswer, permissionsOf, TEST_LIMITS, TEST_PRICING, USER_ID } from "./fakes.ts";

// 30.11.2026: every question that used get_report ended with AGENT_FORBIDDEN, because the report was captured as rows
// of a Nexus section named "undefined". The access check here behaves like the real one: unknown sections are refused.
const realisticAccess = async (records: { section: string }[]) => records.every(record => SYSTEM_BY_KEY.has(record.section));
const receivables = { rows: [{ customer_name: "Клиент А", balance: "1000", currency: "KZT" }] };
const base = (provider: ScriptedProvider, grants: () => string[], checked: string[][]) => ({
  channel: "web" as const, userId: USER_ID, provider, ledger: new FakeLedger(), permissions: permissionsOf(grants), limits: TEST_LIMITS, pricing: TEST_PRICING,
  data: fakeData({
    async readReport() { return receivables; },
    async readSystem() { return { rows: [], total: 0 }; },
    async verifySystemAccess(records) { checked.push(records.map(record => record.section)); return realisticAccess(records); },
  }),
});

it("a report followed by more steps is answered, not refused", async () => {
  const checked: string[][] = [];
  const provider = new ScriptedProvider([
    toolCall("r", "get_report", { report: "receivables" }),
    toolCall("s", "search_system", { section: "shipments", query: "AB-12" }),
    finalAnswer({ facts: [], commentary: [{ kind: "explanation", text: "Готово." }], limitations: [] }),
  ]);
  const result = await runAgent("Дебиторка и поставка AB-12", base(provider, () => ["agent.use", "receivables.view", "shipments.view"], checked));
  assert.ok(result.ok, JSON.stringify(result));
  assert.ok(checked.flat().every(section => section !== "undefined" && section !== "receivables"), "a report is not checked as a section");
});

it("a report stays guarded by its permission when it is revoked mid-run", async () => {
  let grants = ["agent.use", "receivables.view"];
  const provider = new ScriptedProvider([
    toolCall("r", "get_report", { report: "receivables" }),
    () => { grants = ["agent.use"]; return finalAnswer({ facts: [], commentary: [], limitations: [] }); },
  ]);
  const result = await runAgent("Дебиторка", base(provider, () => grants, []));
  assert.ok(!result.ok);
  assert.equal(result.code, "AGENT_FORBIDDEN");
});
