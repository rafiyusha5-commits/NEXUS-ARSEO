import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { read, root } from "./files.ts";

// Every mistake of the past and what stops it now (docs/regression-guards.md). A check may be rewritten or renamed, but
// not disappear: then the mistake it stands for could come back unnoticed.
type Entry = { commit: string; date: string; kind: string; level: "new" | "own" | "added" | "ci" | "none"; by: string[] };
const registry = JSON.parse(read("tests/guards/registry.json")) as Entry[], guide = read("docs/regression-guards.md");

describe("the registry of past mistakes", () => {
  it("names each fix once, with what stops it", () => {
    assert.deepEqual(registry.filter((entry, index) => registry.findIndex(other => other.commit === entry.commit) !== index), []);
    assert.deepEqual(registry.filter(entry => !/^[0-9a-f]{7,40}$/.test(entry.commit) || !/^\d{4}-\d\d-\d\d$/.test(entry.date) || (entry.level === "none") !== !entry.by.length), []);
  });
  it("names checks that exist and run", () => {
    const config = read("eslint.config.mjs"), workflow = read(".github/workflows/checks.yml");
    const alive = (check: string) => {
      const [first, second] = check.split(" ");
      if (first === "eslint") return config.includes(`"${second}": ["error"`) || config.includes(`"${second}": "error"`);
      if (first === "job") return new RegExp(`^  ${second}:$`, "m").test(workflow);
      return existsSync(join(root, first)) && (!second || (read(first).includes(second) && workflow.includes(second)));
    };
    assert.deepEqual([...new Set(registry.flatMap(entry => entry.by))].filter(check => !alive(check)), [], "проверку переименовали или убрали: исправьте registry.json или верните её");
  });
  it("explains every kind of mistake", () => {
    assert.deepEqual([...new Set(registry.map(entry => entry.kind))].filter(kind => !guide.includes(`\`${kind}\``)), []);
  });
});
