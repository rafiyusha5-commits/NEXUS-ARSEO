import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { pagesText, proposedStarts, proposeSplit, splitParts } from "../../src/lib/documents/split-plan.ts";

// «Разделить по страницам» (variant 3Б). Synthetic page kinds only.
describe("proposeSplit", () => {
  it("joins an unrecognised page to the document before it", () => {
    assert.deepEqual(proposeSplit(["cmr", "invoice", null, "packing_list", null]), ["cmr", "invoice", "invoice", "packing_list", "packing_list"]);
  });
  it("gives leading unknown pages the first recognised kind, and nothing recognised is «other»", () => {
    assert.deepEqual(proposeSplit([null, "invoice", "cmr"]), ["invoice", "invoice", "cmr"]);
    assert.deepEqual(proposeSplit([null, null]), ["other", "other"]);
  });
  it("ignores kinds a part cannot have", () => {
    assert.deepEqual(proposeSplit(["cmr", "supplier_contract", "skip"]), ["cmr", "cmr", "cmr"]);
  });
  it("starts a document at the first page and at each change of kind", () => {
    assert.deepEqual(proposedStarts(["cmr", "invoice", "invoice", "packing_list"]), [true, true, false, true]);
  });
});

describe("splitParts", () => {
  it("makes one part of consecutive pages of a kind", () => {
    assert.deepEqual(splitParts(["cmr", "invoice", "invoice", "packing_list"], [true, false, false, false]), [
      { kind: "cmr", first: 1, last: 1 }, { kind: "invoice", first: 2, last: 3 }, { kind: "packing_list", first: 4, last: 4 },
    ]);
  });
  it("splits two documents of one kind where the employee says so", () => {
    assert.deepEqual(splitParts(["invoice", "invoice", "invoice"], [true, false, true]), [{ kind: "invoice", first: 1, last: 2 }, { kind: "invoice", first: 3, last: 3 }]);
  });
  it("leaves skipped pages out and ends the part before them", () => {
    assert.deepEqual(splitParts(["cmr", "skip", "cmr", "invoice"], [true, false, false, false]), [
      { kind: "cmr", first: 1, last: 1 }, { kind: "cmr", first: 3, last: 3 }, { kind: "invoice", first: 4, last: 4 },
    ]);
  });
  it("refuses one document, an unknown kind and more than twenty parts", () => {
    assert.match((splitParts(["cmr", "cmr"], [true, false]) as { error: string }).error, /один документ/);
    assert.match((splitParts(["cmr", "skip"], [true, false]) as { error: string }).error, /один документ/);
    assert.match((splitParts(["cmr", "contract"], [true, true]) as { error: string }).error, /страницы 2/);
    assert.match((splitParts([], []) as { error: string }).error, /нет страниц/);
    assert.match((splitParts(Array(21).fill("cmr"), Array(21).fill(true)) as { error: string }).error, /20/);
  });
  it("names the pages of a part", () => {
    assert.equal(pagesText({ first: 2, last: 2 }), "стр. 2");
    assert.equal(pagesText({ first: 2, last: 4 }), "стр. 2–4");
  });
});
