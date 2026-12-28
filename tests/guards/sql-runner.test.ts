import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { dirname, join, normalize } from "node:path";
import { list, read, root } from "./files.ts";

// The SQL tests also run in Docker, where only a few folders are copied: a file taken from anywhere else is missing
// there, and that is found only by the slowest job. Of scripts/ the pilot takes the runner and test-*.mjs.
const runners = ["scripts/test-db-docker.mjs", "scripts/test-shipment-pilot.mjs"].map(path => [...read(path).matchAll(/resolve\(root, '([^']+)'\)/g)].map(match => match[1]).filter(name => name !== "scripts"));
const inDocker = (path: string) => /^scripts\/test-[^/]+\.mjs$/.test(path) || runners.every(copied => copied.some(name => path === name || path.startsWith(`${name}/`)));

describe("files of the SQL tests", () => {
  it("knows what the Docker runner copies", () => { for (const copied of runners) assert.ok(copied.includes("supabase") && copied.length >= 3); });
  it("exist and are copied into Docker", () => {
    const wrong: string[] = [];
    for (const path of list("supabase/tests", /\.sql$/)) for (const [, name] of read(path).matchAll(/^\\set +\w+ +:repo_root +'\/([^']+)'/gm)) if (!existsSync(join(root, name)) || !inDocker(name)) wrong.push(`${path}: ${name}`);
    for (const path of list("supabase/tests", /\.sql$/)) for (const [, relative, name] of read(path).matchAll(/^\\i(r?) +(\S+)/gm)) {
      const target = name.startsWith(":repo_root/") ? name.slice(11) : normalize(join(dirname(path), name));
      if (name.startsWith(":") && !name.startsWith(":repo_root/")) continue; // a path the runner passes
      if (!relative && !name.startsWith(":repo_root/")) wrong.push(`${path}: ${name} — путь зависит от каталога запуска, возьмите \\ir`);
      else if (!existsSync(join(root, target)) || !inDocker(target)) wrong.push(`${path}: ${name}`);
    }
    // but the check of the application's requests, which Docker leaves out together with the packages it needs
    const runner = read("scripts/test-db.sh").replace(/^if \[\[ -f "\$ROOT\/node_modules[\s\S]*?^fi$/m, "");
    for (const [, name] of runner.matchAll(/"\$ROOT\/([^"$*]+\.[a-z]+)"/g)) if (!existsSync(join(root, name)) || !inDocker(name)) wrong.push(`scripts/test-db.sh: ${name}`);
    assert.deepEqual(wrong, []);
  });
  it("run with all their guards in the job of the database", () => {
    const job = /^  database:$([\s\S]*?)^  [a-z-]+:$/m.exec(read(".github/workflows/checks.yml"))![1];
    assert.match(job, /run: pnpm run test:db/);
    assert.doesNotMatch(job, /NEXUS_TEST_GUARDS/);
  });
  it("roll their data back, so that the guards see it and the next test does not", () => {
    const keeps = list("supabase/tests", /\.test\.sql$/).filter(path => !/^rollback *;/m.test(read(path)));
    assert.deepEqual(keeps.map(path => path.split("/").pop()), KEEPS, "закончите тест rollback; — перед ним работает проверка утечек (guards/disclosure.sql)");
  });
});
// They read only the schema, or leave data that later tests need.
const KEEPS = ["all_foreign_key_indexes", "assistant_deadline_upgrade", "assistant_document_upgrade", "calculator_master_data", "calculator_product_matching", "conformity_declaration",
  "document_generation", "documents_rls", "export_document_package", "hot_table_foreign_key_indexes", "integration_registry", "migration_reapply", "operations_walk", "price_visibility",
  "reference_import", "security_audit", "shipment_execution", "shipment_number_reapply", "tasks_notifications", "templates_listing_cards", "zz_personal_deny_matrix"].map(name => `${name}.test.sql`);
