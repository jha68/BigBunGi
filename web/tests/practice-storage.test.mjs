import test from "node:test";
import assert from "node:assert/strict";
import { mergePracticeEdit } from "../src/practice-storage.js";

test("each tab writes only its changed practice fields, including explicit deletions", () => {
  const id = "t1-01", other = "t1-02";
  const before = {
    selected: id, drafts: { [id]: "original" }, notes: { [id]: "note" }, highlights: { [id]: [] },
    answers: { [id]: { a: "1", b: "2" } }, progress: { [id]: { passed: true, retryMarked: true } },
  };
  const stored = {
    ...before, selected: other, drafts: { ...before.drafts, [other]: "other draft" }, notes: { ...before.notes, [other]: "other note" },
    highlights: { [id]: ["highlight"] }, answers: { [id]: { a: "1", b: "3" } },
    progress: { [id]: { ...before.progress[id], viewed: true } },
  };
  const next = {
    ...before, drafts: { [id]: "" }, notes: {}, answers: { [id]: { b: "2" } },
    progress: { [id]: { passed: true, retryMarked: false } },
  };
  assert.deepEqual(mergePracticeEdit(stored, before, next), {
    selected: other, drafts: { [id]: "", [other]: "other draft" }, notes: { [other]: "other note" },
    highlights: { [id]: ["highlight"] }, answers: { [id]: { b: "3" } },
    progress: { [id]: { passed: true, retryMarked: false, viewed: true } },
  });
  assert.equal(mergePracticeEdit(stored, before, before), stored);
});
