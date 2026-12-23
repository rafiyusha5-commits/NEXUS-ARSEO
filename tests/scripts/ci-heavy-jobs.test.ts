import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";

// The three heavy jobs run only for a PR that can be merged (not a draft) and on a manual run (docs/ci.md). GitHub does
// not merge a draft, so they cannot be skipped on the way to main. The four quick jobs run on every event.
const workflow = readFileSync(join(import.meta.dirname, "../../.github/workflows/checks.yml"), "utf8");
const HEAVY = ["pilot-docker", "historical-readiness", "recovery-drill"];
const QUICK = ["app", "database", "audit", "ocr"];
const CONDITION = "if: github.event_name == 'workflow_dispatch' || (github.event_name == 'pull_request' && !github.event.pull_request.draft)";

const jobs = new Map(workflow.slice(workflow.indexOf("\njobs:\n") + 7).split(/\n(?=  [a-z-]+:\n)/)
  .map(block => [/^\n?  ([a-z-]+):/.exec(block)?.[1] ?? "", block] as const));
/** The job's own condition: four spaces deep, unlike the conditions of its steps. */
const condition = (name: string) => jobs.get(name)?.split("\n").find(line => /^ {4}if:/.test(line))?.trim();

describe("when CI jobs run", () => {
  it("knows every job of the workflow", () => {
    assert.deepEqual([...jobs.keys()].filter(Boolean).sort(), [...HEAVY, ...QUICK].sort());
  });

  it("runs the heavy jobs only for a PR ready to merge and by hand", () => {
    for (const name of HEAVY) assert.equal(condition(name), CONDITION, name);
  });

  it("runs the quick jobs always", () => {
    for (const name of QUICK) assert.equal(condition(name), undefined, name);
  });

  it("starts again when a draft becomes ready, so the heavy jobs run on the same commit", () => {
    assert.match(workflow, /\n {4}types: \[opened, synchronize, reopened, ready_for_review\]\n/);
    assert.match(workflow, /\n {2}workflow_dispatch:\n/);
  });
});
