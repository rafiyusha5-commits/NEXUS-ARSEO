import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { runAgent } from "../../src/lib/agent/runner.ts";
import { REPORT_BY_KEY, REPORT_TOOLS } from "../../src/lib/agent/report-tools.ts";
import { goodsShipments, type GoodsLine, type GoodsShipment, type ShipmentGoods } from "../../src/lib/agent/shipment-goods.ts";
import { TOOL_BY_NAME } from "../../src/lib/agent/tools.ts";
import { FakeLedger, ScriptedProvider, TEST_LIMITS, TEST_PRICING, USER_ID, fakeData, finalAnswer, permissionsOf, toolCall } from "./fakes.ts";

// «Какая сумма по заказу AB-12?» (02.01.2027). All codes, numbers and amounts are invented.
const ID = "11111111-1111-4111-8111-111111111111";
const shipment = (over: Partial<GoodsShipment> = {}): GoodsShipment => ({ id: ID, shipment_number: "IMP-2026-9041", project_code: "AB-12, Cd-7", status: "in_transit", currency: "EUR", ...over });
const line = (truck: number | null, order_code: string | null, quantity: number | string, price: number | string | null, currency: string | null = "EUR"): GoodsLine => ({ truck, order_code, uom: "piece", quantity, price, currency });
const LINES = [line(1, "AB-12", "1000", "12.345"), line(1, "Cd-7", 10, 2.5), line(2, "AB-12", 200, 1.1)];
const goods = (lines: GoodsLine[], over: Partial<GoodsShipment> = {}, cancelled: string[] = []): ShipmentGoods => ({ shipments: [{ ...shipment(over), lines }], cancelled });

async function report(answer: ShipmentGoods, input: Record<string, string>) {
  const asked: unknown[] = [];
  const data = fakeData({ async readReport() { throw new Error("the report reads the lines itself"); }, async readShipmentGoods(what) { asked.push(what); return answer; } });
  const result = await REPORT_TOOLS[0].run({ userId: USER_ID, data, signal: new AbortController().signal }, { report: "shipment_goods", ...input });
  const rows = result.rows.map(row => Object.fromEntries(String(row.values.record_details).replaceAll("\u00a0", " ").split("\n").map(part => { const at = part.lastIndexOf(": "); return [part.slice(0, at), part.slice(at + 2)]; })));
  return { result, rows, asked, find: (order: string, truck: string) => rows.find(row => row["заказ"] === order && row["машина"] === truck) };
}

describe("purchase amount of an order, a truck and a shipment", () => {
  it("gives the order in total and by truck, however the code is written", async () => {
    for (const query of ["AB-12", "AB 12", "АБ12"]) {
      const { rows, find, asked, result } = await report(goods(LINES), { query });
      assert.deepEqual(asked, [{ query }]);
      assert.equal(rows.length, 3, "the other order is not in the answer");
      assert.equal(find("AB-12", "все машины")!["сумма закупки, EUR"], "12 565");
      assert.equal(find("AB-12", "№1")!["сумма закупки, EUR"], "12 345");
      assert.equal(find("AB-12", "№2")!["сумма закупки, EUR"], "220");
      assert.equal(rows[0]["поставка"], "IMP-2026-9041", "the number of the shipment reaches the model");
      assert.deepEqual(result.rows[0].entity, { type: "shipment", id: ID }, "the answer links to the shipment and remembers it");
    }
  });

  it("gives a shipment in total, by truck, by order and by both", async () => {
    const { rows, find, asked } = await report(goods(LINES), { shipment_id: ID });
    assert.deepEqual(asked, [{ shipmentId: ID }]);
    assert.equal(rows.length, 8);
    assert.equal(find("все заказы", "все машины")!["сумма закупки, EUR"], "12 590");
    assert.equal(find("все заказы", "№1")!["сумма закупки, EUR"], "12 370");
    assert.equal(find("Cd-7", "все машины")!["сумма закупки, EUR"], "25");
    assert.equal(find("Cd-7", "№1")!["количество, шт."], "10");
  });

  it("a shipment of one order needs no code on its lines", async () => {
    const { rows } = await report(goods([line(1, null, 4, 2)], { project_code: "AB-12" }), { query: "AB-12" });
    assert.equal(rows.length, 1);
    assert.equal(rows[0]["сумма закупки, EUR"], "8");
  });

  it("says what is not in the sum: lines without a price, without an order, a cancelled shipment", async () => {
    const { rows } = await report(goods([...LINES, line(2, "AB-12", 5, null), line(2, null, 7, 3)], {}, ["IMP-2026-9040"]), { query: "AB-12" });
    assert.equal(rows[0]["отменённые поставки с этим кодом не учтены"], "IMP-2026-9040");
    assert.equal(rows[1]["позиций без цены"], "1");
    assert.equal(rows[1]["ещё позиций без номера заказа (в сумму не вошли)"], "1");
    const empty = await report(goods([]), { query: "AB-12" });
    assert.deepEqual([empty.rows.length, empty.rows[0]["позиций"], empty.rows[0]["сумма закупки, EUR"]], [1, "0", undefined], "no lines is not a zero amount");
  });

  it("keeps currencies apart", async () => {
    const { rows } = await report(goods([line(1, "AB-12", 2, 5), line(1, "AB-12", 2, 7, "USD")]), { query: "AB-12" });
    assert.deepEqual([rows[0]["сумма закупки, EUR"], rows[0]["сумма закупки, USD"]], ["10", "14"]);
  });

  it("asks for a code or a shipment instead of reading everything", async () => {
    const { result, asked } = await report(goods(LINES), {});
    assert.equal(result.rows.length, 0);
    assert.match(result.notes[0], /нужно: query/);
    assert.deepEqual(asked, []);
  });

  it("needs both the shipments and the purchase prices", () => {
    assert.deepEqual(REPORT_BY_KEY.get("shipment_goods")!.permissions, ["shipments.view", "prices.purchase.view"]);
  });
});

describe("which shipments are meant", () => {
  const at = (id: string, over: Partial<GoodsShipment>) => shipment({ id, ...over });
  it("the exact order, not a part of another code; a cancelled shipment only when there is no other", () => {
    const found = [at("a", { project_code: "AB-123" }), at("b", { project_code: "AB-12" }), at("c", { project_code: "AB-12", status: "cancelled", shipment_number: "IMP-2026-9040" })];
    const meant = goodsShipments(found, "AB 12");
    assert.deepEqual(meant.shipments.map(item => item.id), ["b"]);
    assert.deepEqual(meant.cancelled, ["IMP-2026-9040"]);
    assert.deepEqual(goodsShipments([found[2]], "AB-12"), { shipments: [found[2]], cancelled: [] });
  });
  it("a shipment number is taken as the database found it", () => {
    assert.equal(goodsShipments([at("a", {})], "IMP 2026 9041").shipments.length, 1);
    assert.equal(goodsShipments([at("a", {})], null).shipments.length, 1);
  });
});

describe("the assistant and the code of an order to a supplier", () => {
  const search = (query: string, section = "sales", rows: Record<string, unknown>[] = []) =>
    TOOL_BY_NAME.get("search_system")!.run({ userId: USER_ID, data: fakeData({ async readSystem() { return { rows, total: rows.length }; } }), signal: new AbortController().signal }, { section, query });

  it("is told where to look when the code is not among the customers' orders", async () => {
    assert.match((await search("AB 12")).notes.join(" "), /shipment_goods/);
    for (const other of [await search("SO-2026-900123"), await search("AB-12", "products"), await search("AB-12", "sales", [{ id: ID, sale_number: "AB-12" }])]) assert.doesNotMatch(other.notes.join(" "), /shipment_goods/);
  });

  it("answers with the amount of the report", async () => {
    const provider = new ScriptedProvider([toolCall("g", "get_report", { report: "shipment_goods", query: "AB-12" }), finalAnswer({ facts: [{ call: "g", row: 0, fields: ["record_details"] }], commentary: [], limitations: [] })]);
    const run = (grants: string[]) => runAgent("Дай сумму по заказу AB-12", { channel: "telegram", userId: USER_ID, provider, ledger: new FakeLedger(), permissions: permissionsOf(() => grants), limits: TEST_LIMITS, pricing: TEST_PRICING,
      data: fakeData({ async readReport() { return {}; }, async readShipmentGoods() { return goods(LINES); } }) });
    const answer = await run(["agent.use", "shipments.view", "prices.purchase.view"]);
    assert.ok(answer.ok, JSON.stringify(answer));
    assert.match(JSON.stringify(answer).replaceAll("\u00a0", " "), /сумма закупки, EUR: 12 565/);
  });
});

it("reads the lines, trucks and prices of the shipment that was meant", () => {
  const result = spawnSync(process.execPath, ["--conditions=react-server", "--import", new URL("./server-condition.mjs", import.meta.url).href, "--disable-warning=MODULE_TYPELESS_PACKAGE_JSON", fileURLToPath(new URL("./shipment-goods-server.check.ts", import.meta.url))], { encoding: "utf8", timeout: 15000 });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Shipment goods server checks passed/);
});
