import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { pageContext, pageContextText } from "../../src/lib/agent/page-context.ts";
import { runAgent } from "../../src/lib/agent/runner.ts";
import { ALL_PERMISSIONS, FakeLedger, SHIPMENT_ID, ScriptedProvider, TEST_LIMITS, TEST_PRICING, USER_ID, fakeData, finalAnswer, permissionsOf } from "./fakes.ts";

// The assistant on every page (owner decision of 05.12.2026): the page a question comes from.
const empty = () => finalAnswer({ facts: [], commentary: [], limitations: [] });
const run = (page: ReturnType<typeof pageContext>, overrides: Partial<Parameters<typeof runAgent>[1]> = {}) => {
  const provider = new ScriptedProvider([empty()]);
  const outcome = runAgent("Что с документами?", { channel: "web", userId: USER_ID, provider, ledger: new FakeLedger(), data: fakeData(),
    permissions: permissionsOf(ALL_PERMISSIONS), limits: TEST_LIMITS, pricing: TEST_PRICING, page, ...overrides });
  return { provider, outcome };
};

describe("page of a question", () => {
  it("knows cards with their open record and sections by a fixed label", () => {
    assert.deepEqual(pageContext(`/shipments/${SHIPMENT_ID}?tab=documents`), { label: "Карточка поставки", section: "shipments", id: SHIPMENT_ID });
    assert.deepEqual(pageContext(`/shipments/${SHIPMENT_ID.toUpperCase()}/reconcile`), { label: "Сверка поставки", section: "shipments", id: SHIPMENT_ID });
    assert.deepEqual(pageContext(`/finance/receivables/${SHIPMENT_ID}`), { label: "Расчёты с клиентом", section: "counterparties", id: SHIPMENT_ID });
    assert.deepEqual(pageContext(`/inventory/${SHIPMENT_ID}`), { label: "Карточка партии", section: "batches", id: SHIPMENT_ID });
    assert.deepEqual(pageContext("/dashboard"), { label: "Дашборд руководителя" });
    assert.deepEqual(pageContext("/shipments/"), { label: "Список поставок" });
    assert.deepEqual(pageContext("/"), { label: "Обзор" });
    assert.deepEqual(pageContext(`/inventory/movements/${SHIPMENT_ID}`), { label: "Складская операция" }, "not in the registry: no record");
  });

  it("passes the period shown, only as two valid dates in order", () => {
    assert.deepEqual(pageContext("/analytics/losses?from=2026-12-01&to=2026-12-31"), { label: "Потери по срокам годности", period: { from: "2026-12-01", to: "2026-12-31" } });
    for (const query of ["from=2026-12-31&to=2026-12-01", "from=2026-02-30&to=2026-03-01", "from=2026-12-01", "from=yesterday&to=today"]) {
      assert.deepEqual(pageContext(`/analytics/losses?${query}`), { label: "Потери по срокам годности" }, query);
    }
  });

  it("knows nothing else: unknown pages, other sites, ids that are not ids, long addresses", () => {
    for (const address of ["/shipments/not-an-id", "/secret-admin", "https://evil.example/shipments", "//evil.example/dashboard",
      `/shipments/${SHIPMENT_ID}/unknown`, `/dashboard?x=${"a".repeat(300)}`, "", null, undefined]) {
      assert.equal(pageContext(address as string), null, String(address));
    }
  });

  it("tells the model a fixed text with the record as a reference", () => {
    const context = pageContext(`/shipments/${SHIPMENT_ID}`)!;
    assert.equal(pageContextText({ label: "Дашборд руководителя" }, null), "Сотрудник задаёт вопрос со страницы Nexus «Дашборд руководителя».");
    const text = pageContextText(context, { section: "shipments", id: SHIPMENT_ID });
    assert.match(text, /^Сотрудник задаёт вопрос со страницы Nexus «Карточка поставки»\. Открытая на странице запись \(ссылка, не факт\): \{"section":"shipments","id":"11111111-1111-4111-8111-111111111111"\}\./);
  });
});

describe("page of a question in an assistant run", () => {
  it("gives the model the page and the open record the employee may see", async () => {
    const { provider, outcome } = run(pageContext(`/shipments/${SHIPMENT_ID}`));
    assert.equal((await outcome).ok, true);
    const messages = JSON.stringify(provider.requests[0].messages);
    assert.match(messages, /со страницы Nexus «Карточка поставки»/);
    assert.ok(messages.includes(SHIPMENT_ID), "the open record as a reference");
  });

  it("keeps only the label when the record is not visible to the employee or its section is not granted", async () => {
    for (const overrides of [{ data: fakeData({ verifySystemAccess: async () => false }) },
      { permissions: permissionsOf(ALL_PERMISSIONS.filter(code => code !== "shipments.view")) }]) {
      const { provider, outcome } = run(pageContext(`/shipments/${SHIPMENT_ID}`), overrides);
      assert.equal((await outcome).ok, true);
      const messages = JSON.stringify(provider.requests[0].messages);
      assert.match(messages, /со страницы Nexus «Карточка поставки»/);
      assert.equal(messages.includes(SHIPMENT_ID), false, "no reference the employee cannot see");
    }
  });

  it("says nothing about a page when there is none", async () => {
    const { provider, outcome } = run(null);
    assert.equal((await outcome).ok, true);
    assert.doesNotMatch(JSON.stringify(provider.requests[0].messages), /со страницы Nexus/);
  });
});
