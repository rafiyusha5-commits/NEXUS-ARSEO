import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { list, read, root } from "./files.ts";
import { baseOf, gitIn, migrationMistakes } from "./merged-migrations.ts";

const names = list("supabase/migrations", /\.sql$/).map(path => path.split("/").pop()!);
// Two branches took one number, or a file was renamed and its old name stayed in the runner, a test or a document.
describe("migrations", () => {
  it("have numbers of twelve digits, each taken once", () => {
    assert.deepEqual(names.filter(name => !/^\d{12}_[a-z0-9_]+\.sql$/.test(name)), []);
    const numbers = names.map(name => name.slice(0, 12));
    assert.deepEqual(numbers.filter((number, index) => numbers.indexOf(number) !== index), [], "номер занят другой миграцией: возьмите следующий");
  });
  it("are named correctly wherever they are named", () => {
    const known = new Set(names);
    const wrong = [...list("scripts", /\.(sh|mjs|mts)$/), ...list("supabase/tests", /\.sql$/), ...list("src", /\.tsx?$/), ...list("tests", /\.(ts|tsx|mjs|sql)$/).filter(path => !path.startsWith("tests/guards/"))]
      .flatMap(path => [...read(path).matchAll(/\b(20\d{10}_[a-z0-9_]+\.sql)\b/g)].filter(match => !known.has(match[1])).map(match => `${path}: ${match[1]}`));
    assert.deepEqual(wrong.filter(line => !/^tests\/scripts\/|^scripts\/migration-registry|migration_registry\.test\.sql/.test(line)), []);
  });
  it("have the test of the time before them under their own name", () => {
    const known = new Set(names);
    assert.deepEqual(list("supabase/tests/before", /\.sql$/).map(path => path.split("/").pop()!).filter(name => !known.has(name)), [], "после переименования миграции проверка «до» не запускается");
  });
  it("come after those of the main branch and leave them as they are", context => {
    const git = gitIn(root), base = baseOf(git, process.env.GITHUB_ACTIONS === "true");
    if (!base) return context.skip("no origin/main in this copy");
    assert.deepEqual(migrationMistakes(git, base, names.map(name => ({ name, path: `supabase/migrations/${name}` })), read), []);
  });
  it("are compared with the main branch correctly", () => {
    const folder = mkdtempSync(join(tmpdir(), "nexus-migrations-")), git = gitIn(folder), path = (name: string) => `supabase/migrations/${name}`;
    const write = (name: string, text: string) => writeFileSync(join(folder, path(name)), text);
    try {
      git(["init", "-q"]); mkdirSync(join(folder, "supabase/migrations"), { recursive: true });
      write("202601010100_a.sql", "select 1;\n"); write("202601020100_b.sql", "create or replace function public.total() returns int language sql as $$ select 2 $$;\n");
      git(["add", "."]); git(["-c", "user.name=t", "-c", "user.email=t@example.invalid", "commit", "-q", "-m", "main"]);
      const check = (...files: string[]) => migrationMistakes(git, "HEAD", files.map(name => ({ name, path: path(name) })), file => readFileSync(join(folder, file), "utf8"));
      write("202601030100_c.sql", "select 3;\n"); write("202601010900_late.sql", "select 4;\n"); write("202601010901_same.sql", "create function public.total() returns int language sql as $$ select 4 $$;\n");
      assert.deepEqual(check("202601010100_a.sql", "202601020100_b.sql", "202601030100_c.sql"), []);
      assert.deepEqual(check("202601010100_a.sql", "202601020100_b.sql", "202601010900_late.sql"), []);
      assert.match(check("202601010100_a.sql", "202601020100_b.sql", "202601010901_same.sql").join(), /same\.sql: function public\.total определяет и 202601020100_b\.sql/);
      assert.match(check("202601010100_a.sql").join(), /b\.sql: уже в main, её нельзя удалить/);
      write("202601010100_a.sql", "select 5;\n");
      assert.match(check("202601010100_a.sql", "202601020100_b.sql").join(), /a\.sql: уже в main и может быть применена/);
    } finally { rmSync(folder, { recursive: true, force: true }); }
  });
});
