import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { foldOpen, foldsCookie, parseFolds, rememberFold, serializeFolds, validFoldId } from "../../src/lib/ui/folds.ts";

// Folding blocks (design step 2): what this device remembers is only the blocks that differ from their default.
describe("folds", () => {
  it("names blocks by kind, never by anything a cookie could smuggle in", () => {
    for (const id of ["batch.main", "shipment.load-lines.warn", "dash.shelf_life.alert"]) assert.ok(validFoldId(id), id);
    for (const id of ["", "Batch.main", "batch main", "batch:main", "batch|main", "a".repeat(49), "1batch", "batch..main", "a.b.c.d.e"]) assert.ok(!validFoldId(id), id);
  });

  it("reads only well-formed entries", () => {
    const state = parseFolds("batch.main:0|batch.regrades:1|bad id:1|batch.status:2|x:1:1|<script>:1|shipment.generate:1");
    assert.deepEqual([...state], [["batch.main", false], ["batch.regrades", true], ["shipment.generate", true]]);
    assert.deepEqual([...parseFolds(undefined)], []);
    assert.deepEqual([...parseFolds("")], []);
  });

  it("opens a block as remembered, else as by default", () => {
    const state = parseFolds("batch.main:0|batch.regrades:1");
    assert.equal(foldOpen(state, "batch.main", true), false);
    assert.equal(foldOpen(state, "batch.regrades", false), true);
    assert.equal(foldOpen(state, "batch.status", false), false);
    assert.equal(foldOpen(undefined, "batch.status", true), true);
  });

  it("forgets a choice equal to the default, so a default can change later", () => {
    let state = rememberFold(new Map(), "batch.regrades", true, false);
    assert.equal(serializeFolds(state), "batch.regrades:1");
    state = rememberFold(state, "batch.main", false, true);
    assert.equal(serializeFolds(state), "batch.regrades:1|batch.main:0");
    state = rememberFold(state, "batch.regrades", false, false);
    assert.equal(serializeFolds(state), "batch.main:0");
    assert.equal(serializeFolds(rememberFold(state, "bad id", true, false)), "batch.main:0", "an invalid name is not stored");
  });

  it("keeps the cookie small: at most 60 blocks, the latest choices win", () => {
    let state = new Map<string, boolean>();
    for (let index = 0; index < 70; index++) state = rememberFold(state, `block.n${index}`, true, false);
    const kept = parseFolds(serializeFolds(state));
    assert.equal(kept.size, 60);
    assert.ok(kept.has("block.n69") && !kept.has("block.n9"));
    assert.ok(foldsCookie(state, true).length < 1200);
  });

  it("is saved for the whole site for a year, not sent to other sites, secure on HTTPS", () => {
    assert.equal(foldsCookie(parseFolds("batch.main:0"), true), "nexus-folds=batch.main:0; Path=/; Max-Age=31536000; SameSite=Lax; Secure");
    assert.equal(foldsCookie(new Map(), false), "nexus-folds=; Path=/; Max-Age=31536000; SameSite=Lax");
  });
});
