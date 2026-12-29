import { describe, it } from "node:test";
import { createRequire } from "node:module";
import { RuleTester, type Rule } from "eslint";
import nexus from "../../eslint-rules/index.mjs";

// Each rule on the mistake it exists for (invalid: the shape the code had before the fix) and on the right code.
const near = createRequire(createRequire(import.meta.url).resolve("eslint-config-next/typescript"));
RuleTester.describe = describe; RuleTester.it = it; RuleTester.itOnly = it.only;
const tester = new RuleTester({ languageOptions: { parser: near("typescript-eslint").parser, parserOptions: { ecmaFeatures: { jsx: true } } } });
const found = (count = 1) => Array.from({ length: count }, () => ({ messageId: "found" }));
const run = (name: keyof typeof nexus.rules, valid: (string | object)[], invalid: (string | { code: string; count: number })[]) =>
  tester.run(name, nexus.rules[name] as unknown as Rule.RuleModule, { valid: valid as never[], invalid: invalid.map(entry => typeof entry === "string" ? { code: entry, errors: found() } : { code: entry.code, errors: found(entry.count) }) });

run("business-date", [
  "const today = businessToday();",
  "new Intl.DateTimeFormat('ru-RU', { timeZone: 'Asia/Almaty', dateStyle: 'medium' }).format(at);",
  "new Date(at).toLocaleString('ru-RU', { timeZone: 'Asia/Almaty' });",
  "const next = new Date(Date.parse(day) + 86400000).toISOString().slice(0, 10);", // arithmetic of calendar days
  "number.toLocaleString('ru-RU');", "row.planned_date.slice(0, 10);",
], [
  "const today = new Date().toISOString().slice(0, 10);",
  "const now = new Date(); const today = now.toISOString().split('T')[0];",
  "new Intl.DateTimeFormat('ru-RU').format(at);", "new Intl.DateTimeFormat('ru-RU', { dateStyle: 'medium' }).format(at);",
  "new Date(at).toLocaleString('ru-RU');", "new Date(at).toLocaleDateString('ru-RU');",
  "const month = now.getMonth();", "day(last.created_at.slice(0, 10));",
]);
run("public-error", [
  "const { error } = await db.from('a').insert({}); if (error) go(publicErrorMessage(error, 'Не удалось'));",
  "const { error } = await db.from('a').insert({}); if (error && /policy/.test(error.message)) deny();",
  "const { error } = await db.rpc('a'); if (error) console.error(error.message);",
  "try { work(); } catch (error) { show(error.message); }",
  "function words(message) { return publicErrorMessage({ message }, 'Не удалось'); } const { error } = await db.rpc('a'); if (error) go(words(error.message));",
], [
  "const { error } = await db.from('a').insert({}); if (error) go('error', error.message);",
  "const { error: failed } = await db.rpc('a'); if (failed) go(`Не удалось: ${failed.message}`);",
  "const answer = await db.rpc('a'); if (answer.error) show(answer.error.message);",
]);
run("checked-write", [
  "const { error } = await supabase.from('a').insert({ b: 1 });", "const answer = await supabase.rpc('a');", "const { data } = await supabase.from('a').select('id').limit(1);",
  "await deps.rpc('a');", "await supabase.from('a').delete().eq('id', id).throwOnError();",
], [
  "await supabase.from('a').update({ b: 1 }).eq('id', id);", "await supabase.rpc('post_document', { p_id: id });", "const { data } = await supabase.from('a').insert({ b: 1 }).select('id').single();",
]);
run("whole-list", [
  "await selectAll((from, to) => supabase.from('products').select('id').order('id').range(from, to));", "await supabase.from('products').select('id').limit(1000);",
  "await supabase.from('products').select('id').eq('id', id);", "await supabase.from('sale_items').select('id').eq('sale_id', id);", "await supabase.from('products').select('id', { count: 'exact', head: true });",
  "async function a() { let query = supabase.from('products').select('id'); query = query.eq('status', 'active'); return query.range(0, 49); }",
  { code: "await supabase.from('currencies').select('id');", options: [{ small: ["currencies"] }] },
], [
  "await supabase.from('products').select('id,name').eq('status', 'active').order('name');", "await supabase.from('products').select('id').limit(3000);", "await supabase.from('products').select('id').range(0, 4999);",
]);
run("form-keeps-input", [
  "<EnteredForm action={save}><input name='a'/></EnteredForm>", "<form action='/sales'><input name='q'/></form>", "<form action={remove}><input type='hidden' name='id'/><button>Удалить</button></form>",
  "<form action={save} onReset={keep}><input name='a'/></form>",
], [
  "<form action={save}><label>Имя<input name='a'/></label></form>", "<form action={save}>{open && <textarea name='a'/>}</form>", "<form action={save}>{rows.map(row => <select key={row.id} name='a'/>)}</form>",
]);
run("live-file-list", [
  "function pick(event) { const files = Array.from(event.target.files ?? []); add(files); event.target.value = ''; }", "function pick(event) { add([...event.target.files]); event.target.value = ''; }",
  "function add(files: FileList) { const chosen = Array.from(files); setRows(rows => [...rows, ...chosen]); }",
], [
  "function pick(event) { add(event.target.files); event.target.value = ''; }", "function add(files: FileList) { setRows(rows => [...rows, ...Array.from(files)]); }",
]);
run("no-fixed-wait", [
  "await page.waitForFunction(() => document.activeElement?.textContent === 'Готово');", "assert.equal(await page.getByRole('button').count(), 1);",
], [
  "await page.waitForTimeout(150);", "assert.equal(await page.evaluate(() => document.activeElement?.textContent), 'Готово');",
]);
run("request-origin", [
  "function POST(request) { const origin = request.headers.get('origin'); if (!origin || origin !== new URL(request.url).origin) return deny(); }",
  "redirect(safeNextPath(form.get('next')));", "redirect(`/sales/${id}`);", "const type = request.headers.get('content-type');",
], [
  "async function send() { const origin = (await headers()).get('origin'); await invite(`${origin}/auth/confirm`); }", "redirect(String(form.get('next')));", "const next = url.searchParams.get('next'); redirect(next);",
]);
