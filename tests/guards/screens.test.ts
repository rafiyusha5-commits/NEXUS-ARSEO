import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { list, read, root } from "./files.ts";

// What a new screen is easily made without, said in seconds by «pnpm test» instead of after twenty minutes of CI.
describe("a new screen", () => {
  it("with a date field is in the gallery of date fields", () => {
    const gallery = read("tests/ui/date-fields.browser.tsx");
    const missing = list("src", /\.tsx$/).filter(path => /type="(date|datetime-local|month|time)"/.test(read(path)) && !gallery.includes(`"${path}"`));
    assert.deepEqual(missing, [], "добавьте файл в sources подходящей формы в tests/ui/date-fields.browser.tsx: проверка вида полей дат");
  });
  it("named by the gallery still has its date field", () => {
    const named = [...read("tests/ui/date-fields.browser.tsx").matchAll(/"(src\/[^"]+\.tsx)"/g)].map(match => match[1]);
    assert.ok(named.length > 20);
    assert.deepEqual(named.filter(path => !existsSync(join(root, path))), [], "файла больше нет: уберите его из sources");
  });
  it("beside a parallel slot has a default page: without it «next build --webpack» stops", () => {
    const folders = [...new Set(list("src/app", /^(page|default|layout)\.tsx$/).map(path => dirname(path)))];
    const slots = new Set(folders.flatMap(folder => { const parts = folder.split("/"), at = parts.findIndex(part => part.startsWith("@")); return at < 0 ? [] : [parts.slice(0, at + 1).join("/")]; }));
    assert.ok(slots.size > 0);
    const missing = [...slots].flatMap(slot => [slot, dirname(slot)]).filter(folder => !readdirSync(join(root, folder)).includes("default.tsx"));
    assert.deepEqual(missing, []);
  });
});
