import { test } from "node:test";
import assert from "node:assert/strict";
import {
  syncRequest,
  sameState,
  normalizeState,
  hasRecords,
  rebaseLearningState,
} from "../src/sync.js";
import { mergeMockRecords } from "../src/mock-records.js";

test("sync sends credentials as cookies, keeps passwords out of URLs and exposes conflicts", async () => {
  let captured;
  await syncRequest(
    "https://sync.example",
    "/login",
    "POST",
    { password: "test-only" },
    async (url, options) => {
      captured = { url, options };
      return Response.json({ ok: true });
    },
  );
  assert.equal(captured.url, "https://sync.example/login");
  assert.equal(captured.options.credentials, "include");
  assert.equal(captured.options.cache, "no-store");
  await assert.rejects(
    () =>
      syncRequest("", "/state", "PUT", {}, async () =>
        Response.json({ error: "conflict" }, { status: 409 }),
      ),
    (e) => e.status === 409,
  );
  await assert.rejects(
    () =>
      syncRequest("", "/state", "GET", undefined, async () => {
        throw new TypeError();
      }),
    (e) => e.status === 0 && e.message.includes("기록은 유지"),
  );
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
  assert.ok(!hasRecords({ selected: "t1-02" }));
  assert.ok(hasRecords({ notes: { "t1-01": "note" } }));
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
