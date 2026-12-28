import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { checkApplication, checkRegistry, newDynamic, type Catalog } from "../../scripts/check-db-contract.mts";

// The check of requests to the database must itself notice each kind of mistake it exists for: a small schema, a small
// application with one mistake at a time. The real application is checked in CI against the real schema (docs/ci.md).
const column = (type: string, authenticated = "riu") => ({ type, authenticated, service_role: "riu" });
const catalog: Catalog = {
  tables: {
    orders: { columns: { id: column("uuid"), status: column("text"), number: column("text"), customer_id: column("uuid"), author_id: column("uuid"), cost: column("numeric", "") }, primary: ["id"],
      links: [{ name: "orders_customer_fkey", to: "people", columns: ["customer_id"] }, { name: "orders_author_fkey", to: "people", columns: ["author_id"] }], values: { status: ["draft", "shipped"] } },
    people: { columns: { id: column("uuid"), name: column("text") }, primary: ["id"], links: [], values: {} },
    links: { columns: { id: column("uuid"), entity_id: column("uuid") }, primary: ["id"], links: [], values: {} },
  },
  functions: {
    ship_order: [{ arguments: ["p_id", "p_note"], required: 1, authenticated: true, service_role: true }],
    import_all: [{ arguments: [], required: 0, authenticated: false, service_role: true }],
  },
};
function check(body: string) {
  const root = mkdtempSync(join(tmpdir(), "nexus-contract-"));
  try {
    mkdirSync(join(root, "src"));
    writeFileSync(join(root, "tsconfig.json"), JSON.stringify({ compilerOptions: { target: "ES2022", module: "ESNext", moduleResolution: "bundler", strict: true, noEmit: true }, include: ["src"] }));
    writeFileSync(join(root, "src/page.ts"), `declare function requireUser(): Promise<{ supabase: any }>; declare function createAdminClient(): any;\nexport async function page(name: string) {\nconst { supabase } = await requireUser();\n${body}\n}\n`);
    return checkApplication(root, catalog);
  } finally { rmSync(root, { recursive: true, force: true }); }
}
const mistake = (body: string, expected: RegExp) => {
  const { problems } = check(body);
  assert.equal(problems.length, 1, `${body}\n${problems.join("\n")}`);
  assert.match(problems[0], expected);
};

describe("requests of the application against the schema", () => {
  it("accepts correct requests", () => {
    const report = check(`await supabase.from("orders").select("id,number,customer:people!orders_customer_fkey(name)").eq("status", "shipped").order("number");
      await supabase.from("orders").insert({ number: "1", status: "draft" });
      await supabase.rpc("ship_order", { p_id: "1" });
      await createAdminClient().from("orders").select("cost");`);
    assert.deepEqual(report.problems, []); assert.deepEqual(report.unresolved, []);
    assert.equal(report.requests, 3); assert.equal(report.calls, 1);
  });
  it("finds a table and a column that do not exist", () => {
    mistake(`await supabase.from("order").select("id");`, /order/);
    mistake(`await supabase.from("orders").select("id,title");`, /title/);
    mistake(`await supabase.from("orders").select("id").eq("state", "x");`, /state/);
    mistake(`await supabase.from("orders").update({ title: "x" }).eq("id", name);`, /title/);
  });
  it("finds an embedded table without a link and with two", () => {
    mistake(`await supabase.from("links").select("id,orders(number)");`, /orders/);
    mistake(`await supabase.from("orders").select("id,people(name)");`, /people/);
  });
  it("finds a column closed to the role that asks", () => mistake(`await supabase.from("orders").select("id,cost");`, /cost/));
  it("finds a value the column cannot hold", () => mistake(`await supabase.from("orders").select("id").eq("status", "sent");`, /sent/));
  it("finds an unknown function, argument, a forgotten one and a closed function", () => {
    mistake(`await supabase.rpc("ship_orders", { p_id: "1" });`, /ship_orders/);
    mistake(`await supabase.rpc("ship_order", { p_id: "1", p_text: "" });`, /p_text/);
    mistake(`await supabase.rpc("ship_order", { p_note: "" });`, /p_id/);
    mistake(`await supabase.rpc("import_all");`, /import_all/);
    mistake(`const rpc = async (code: string, args: object) => supabase.rpc(code, args); await rpc("ship_orders", { p_id: name });`, /ship_orders/);
  });
  it("reports a request it cannot read, and only the listed places may stay so", () => {
    const { unresolved } = check(`await supabase.from(name).select("id");`);
    assert.equal(unresolved.length, 1);
    assert.equal(newDynamic(unresolved, {}).length, 1);
    assert.deepEqual(newDynamic(unresolved, { "src/page.ts": { places: 1 } }), []);
    assert.match(newDynamic([], { "src/page.ts": { places: 1 } })[0], /стало меньше/);
  });
  it("checks what the assistant reads by name", () => {
    assert.deepEqual(checkRegistry(catalog, [{ key: "orders", table: "orders", columns: ["id", "number"], idColumn: "id" }], ["ship_order"]), []);
    assert.equal(checkRegistry(catalog, [{ key: "orders", table: "orders", columns: ["id", "cost", "title"], idColumn: "id" }, { key: "import", table: "", columns: [], idColumn: "id", rpc: "import_all" }], ["none"]).length, 4);
  });
});
