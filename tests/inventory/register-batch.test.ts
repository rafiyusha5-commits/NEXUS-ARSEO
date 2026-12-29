import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import ts from "typescript";
import * as messages from "../../src/lib/errors/public-message.ts";

// «Зарегистрировать партию»: the database refuses goods that are already in stock (202612280100), and the employee must
// read why. The real action runs with the real error rules; the database and the redirect are replaced.
const code = ts.transpileModule(readFileSync(new URL("../../src/app/inventory/actions.ts", import.meta.url), "utf8"), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;

async function register(error: { code: string; message: string } | null) {
  const modules: Record<string, unknown> = {
    "next/cache": { revalidatePath() {} },
    "next/navigation": { redirect(url: string) { throw new Error(url); } },
    "@/lib/auth/access": { requireUser: async () => ({ supabase: { rpc: async () => ({ data: null, error }) } }) },
    "@/lib/errors/public-message": messages,
  };
  const exported: { receiveBatch?: (data: FormData) => Promise<void> } = {};
  new Function("require", "exports", code)((name: string) => modules[name] ?? assert.fail(`unexpected import ${name}`), exported);
  const form = new FormData();
  for (const [key, value] of Object.entries({
    shipment_item_id: "d7000000-0000-4000-8000-000000000001", warehouse_id: "d7000000-0000-4000-8000-000000000002",
    batch_number: "LOT-1", expiry_date: "2027-10-01", quantity: "100",
  })) form.set(key, value);
  const url = await exported.receiveBatch!(form).then(() => assert.fail("the action always redirects"), (thrown: Error) => thrown.message);
  return new URL(url, "http://nexus.test").searchParams;
}

describe("registering a batch by hand", () => {
  it("tells the employee why goods already in stock are refused", async () => {
    const reason = "Товар уже принят на склад с автомобилем №1: повторная регистрация удвоит остаток";
    assert.equal((await register({ code: "P0001", message: reason })).get("error"), reason);
  });

  it("keeps the database's own errors to itself and does not speak of issuing goods", async () => {
    const shown = (await register({ code: "XX000", message: "relation inventory_batches is broken" })).get("error");
    assert.equal(shown, "Не удалось зарегистрировать партию.");
  });

  it("confirms a registered batch", async () => {
    assert.equal((await register(null)).get("success"), "Партия принята и добавлена в остатки");
  });
});
