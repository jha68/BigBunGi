import { test } from "node:test";
import assert from "node:assert/strict";
import {
  sameState,
  normalizeState,
  unsavedLearningItems,
  rebaseLearningState,
  resumePracticeId,
} from "../src/learning-state.js";
import { mergeMockRecords, reconcileImportedExam } from "../src/mock-records.js";

test("resume uses the last practice question or recovers legacy work when home was saved", () => {
  const catalog = ["t1-01", "t1-02", "t3-01"].map(id => ({ id }));
  const resume = value => resumePracticeId(catalog, normalizeState(value));
  assert.equal(resume({}), null);
  assert.equal(resume({ selected: "home", notes: { "r12-01": "시험 메모" } }), null);
  assert.equal(resume({ selected: "t3-01" }), "t3-01");
  assert.equal(resume({ selected: "home", drafts: { "t1-02": "" } }), "t1-02");
  const progress = { "t3-01": { attempts: 1, at: "2026-07-01" }, "t1-01": { passed: true, at: "2026-06-01" } };
  assert.equal(resume({ selected: "t3-99", progress }), "t3-01");
  assert.equal(resume({ selected: "t1-02", progress }), "t1-02");
});

test("sync preserves another tab's resume location when rebasing an unrelated edit", () => {
  const base = normalizeState({ selected: "t1-01" });
  const remote = { ...base, selected: "t2-02" };
  const local = { ...base, notes: { "t1-01": "정리" } };
  assert.equal(rebaseLearningState(base, local, remote).selected, "t2-02");
  assert.equal(rebaseLearningState(base, { ...local, selected: "t3-01" }, remote).selected, "t3-01");
});

test("retry edits rebase per field, preserve cleared answers and old grades, and reject overlapping edits", () => {
  const state = (id, retries) => normalizeState({ mockExam: {
    completed: { 12: { id, round: 12, updatedAt: 10, retries } },
  } });
  const q = "r12-01";
  const base = state("exam", { [q]: { code: "old", answers: { a: "one", b: "two" } } });
  const local = state("exam", { [q]: { code: "old", answers: { a: "", b: "two" } } });
  const remote = state("exam", { [q]: { code: "new", answers: { a: "one", b: "three" }, grade: { earned: 10 } } });
  const merged = rebaseLearningState(base, local, remote).mockExam.completed[12].retries[q];
  assert.equal(merged.code, "new");
  assert.deepEqual(merged.answers, { a: "", b: "three" });
  assert.equal(merged.bestEarned, 10);
  assert.equal(merged.grade, undefined);
  assert.equal(rebaseLearningState(base, local, state("exam", { [q]: {answers:{a:"other"}} })), null);
  assert.equal(rebaseLearningState(base, local, state("different", {})), null);
  const noGrade = {code:"draft", answers:{a:"9"}};
  const cached = mergeMockRecords(state("exam", { [q]: noGrade }).mockExam, state("exam", { "r12-02": {} }).mockExam);
  assert.deepEqual(cached.completed[12].retries[q], noGrade);
});
test("record comparison tolerates ordering but preserves cleared code, notes and progress", () => {
  assert.ok(sameState(null, {}));
  assert.ok(
    sameState(
      { notes: { "t1-02": "b", "t1-01": "a" } },
      { notes: { "t1-01": "a", "t1-02": "b" } },
    ),
  );
  assert.ok(
    !sameState({ drafts: { "t1-01": "code" } }, { drafts: { "t1-01": "" } }),
  );
  assert.deepEqual(Object.keys(normalizeState({ apiKey: "must-not-copy" })), [
    "drafts",
    "answers",
    "notes",
    "highlights",
    "progress",
    "selected",
  ]);
});

test("exam migration preserves rounds, newer submissions and removed bookmarks", () => {
  const remote = {
    completed: { 11: { id: "remote", startedAt: 1, submittedAt: 4 } },
    retryMarks: { 11: [] }, retryMarkTimes: { 11: 8 },
  };
  const local = {
    completed: {
      11: { id: "replaced", startedAt: 2, submittedAt: 3, updatedAt: 5 },
      12: { id: "legacy", startedAt: 1, submittedAt: 6 },
    },
    retryMarks: { 11: ["r11-01"], 12: ["r12-01"] },
  };
  const merged = mergeMockRecords(remote, local);
  assert.deepEqual(merged.completed, { ...remote.completed, 12: local.completed[12] });
  assert.deepEqual(merged.retryMarks, { 11: [], 12: ["r12-01"] });
  assert.deepEqual(normalizeState({ mockExam: merged }).mockExam, merged);
  const updated = { ...remote.completed[11], updatedAt: 9, retries: {} };
  assert.equal(mergeMockRecords(remote, { completed: { 11: updated } }).completed[11], updated);
});

test("synchronizing the same attempt keeps the newest retry drafts and the highest scores", () => {
  const remote = {
    completed: { 12: {
      id: "same-attempt", updatedAt: 10,
      retries: { "r12-01": { code: "older", grade: { earned: 10 } } },
    } },
  };
  const local = {
    completed: { 12: {
      id: "same-attempt", updatedAt: 11,
      retries: {
        "r12-01": { code: "newer", grade: { earned: 0 } },
        "r12-02": { bestEarned: 10 },
      },
    } },
  };
  assert.deepEqual(mergeMockRecords(remote, local).completed[12].retries, {
    "r12-01": { code: "newer", grade: { earned: 0 }, bestEarned: 10 },
    "r12-02": { bestEarned: 10 },
  });
});

test("editing one question does not advance a neighboring legacy draft's timestamp", () => {
  const state = (updatedAt, retries) => ({ completed: { 12: { id: "same", submittedAt: 1, updatedAt, retries } } });
  const a = state(30, {
    "r12-01": { code: "new 1", updatedAt: 30 },
    "r12-02": { code: "legacy 2", bestEarned: 10 },
  });
  const b = state(20, { "r12-02": { code: "new 2", updatedAt: 20 } });
  for (const [first, second] of [[a,b], [b,a]]) {
    const merged = mergeMockRecords(first, second).completed[12].retries;
    assert.equal(merged["r12-01"].code, "new 1");
    assert.deepEqual(merged["r12-02"], { code: "new 2", updatedAt: 20, bestEarned: 10 });
  }
});

test("explicit guest import can clear the last remote round without losing an active local exam", () => {
  const cached = {
    active: { id: "active" }, completed: { 11: { id: "old" }, 12: { id: "unrelated" } },
    retryMarks: { 11: ["r11-01"] }, retryMarkTimes: { 11: 20 },
  };
  const remote = normalizeState({ mockExam: { completed: {} } });
  const updated = reconcileImportedExam(cached, remote.mockExam, [
    { path: ["mockExam", "completed", "11"] },
    { path: ["mockExam", "retryMarks", "11", "r11-01"] },
  ]);
  assert.deepEqual(updated.completed, { 12: cached.completed[12] });
  assert.deepEqual(updated.retryMarks[11], []);
  assert.equal(updated.retryMarkTimes[11], 0);
  assert.equal(updated.active, cached.active);
  assert.equal(cached.completed[11].id, "old");
});

test("logout lists changed or removed fields once and ignores navigation and empty exam records", () => {
  const saved = { selected: "home", notes: { "t1-01": "삭제 예정" }, answers: { "t1-02": { a: 1, b: 2 } } };
  const local = { selected: "t1-02", answers: { "t1-02": { a: 3, b: 4 } }, mockExam: { completed: {} } };
  assert.deepEqual(unsavedLearningItems(local, saved), ["t1-02 · 답안", "t1-01 · 노트"]);
  assert.deepEqual(unsavedLearningItems({ ...saved, selected: "t1-01" }, saved), []);
  assert.deepEqual(unsavedLearningItems({ mockExam: { retryMarks: { 2: ["r02-01"] } } }, {}), [
    "모의시험 결과·재풀이 표시",
  ]);
});
