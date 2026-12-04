import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";

// Every browser check scripts/test-*-ui.mjs runs in CI: directly in .github/workflows/checks.yml or through
// scripts/test-historical-shipment.mjs, which that workflow runs. Until 03.12.2026 eight of them ran nowhere, and one
// had been failing unnoticed since 07.11 (audit 03.12, Ж4).
const root = join(import.meta.dirname, "../..");
const read = (path: string) => readFileSync(join(root, path), "utf8");
const workflow = read(".github/workflows/checks.yml");
const historical = read("scripts/test-historical-shipment.mjs");
const scripts = readdirSync(join(root, "scripts")).filter(name => /^test-.+-ui\.mjs$/.test(name)).sort();
const named = (text: string) => new Set([...text.matchAll(/scripts\/(test-[a-z0-9-]+-ui\.mjs)/g)].map(match => match[1]));

describe("browser checks in CI", () => {
  it("finds the browser checks", () => assert.ok(scripts.length >= 17, `found ${scripts.length}`));

  it("runs every browser check", () => {
    const ran = new Set([...named(workflow), ...named(historical)]);
    assert.deepEqual(scripts.filter(name => !ran.has(name)), [], "add the check to historical-readiness in checks.yml");
  });

  it("runs the historical contract that starts the rest", () => {
    assert.match(workflow, /node scripts\/test-historical-shipment\.mjs/);
  });

  it("keeps the workflow readable as YAML: no unquoted value with \": \"", () => {
    // "- name: Shipment workflow: confirmation" is not valid YAML; GitHub then starts no job at all for the PR.
    const unquoted = workflow.split("\n").map((line, index) => [index + 1, line] as const)
      .filter(([, line]) => !line.trimStart().startsWith("#") && /^\s*(?:- )?[A-Za-z_-]+: (?!['"|>])(.*: .*)$/.test(line));
    assert.deepEqual(unquoted, [], "quote the value");
  });

  it("names only checks that exist", () => {
    const missing = [...named(workflow), ...named(historical)].filter(name => !scripts.includes(name));
    assert.deepEqual(missing, []);
  });
});
