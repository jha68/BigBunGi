import assert from "node:assert/strict";
import test from "node:test";
import { aiBody, fixture, gemini, origin, state, turn } from "./helpers.mjs";
import worker from "../worker.mjs";
import { validConversation } from "../record-validation.mjs";
import { MAX_ANSWER_CHARS, MAX_QUESTION_CHARS } from "../../shared/ai-limits.mjs";

test("saved turns enforce the shared text limits, unique IDs and recovery metadata together", () => {
  const entry = {
    ...turn, question: "가".repeat(MAX_QUESTION_CHARS), answer: "나".repeat(MAX_ANSWER_CHARS),
    aiRequestId: "test-request", aiTerminal: true, aiUnavailable: "expired",
  };
  assert.ok(validConversation([entry], "t1-01"));
  assert.equal(validConversation([entry, entry], "t1-01"), false);
  for (const changes of [
    { aiRequestId: ["test-request"] }, { aiTerminal: "false" }, { aiUnavailable: "new" },
    { question: entry.question + "?" }, { answer: entry.answer + "!" }, { unexpected: true },
  ]) assert.equal(validConversation([{ ...entry, ...changes }], "t1-01"), false);
});

test("record throttling keeps read, edit, import, deletion and other accounts independent", async t => {
  const simple = { limit: 1, period: 10 };
  const f = await fixture({}, { ratelimits: {
    RECORD_LIMITER: { namespace_id: "1652078107", simple },
    BULK_RECORD_LIMITER: { namespace_id: "1652078109", simple },
  } });
  t.after(f.close);
  const a = await f.user(), b = await f.user();
  const write = (user, revision) => f.call("/state", { user, method: "PUT", body: { revision, state } });
  assert.equal((await f.call("/state", { user: a, cookie: b.cookie })).status, 409);
  assert.equal((await write(a, 0)).status, 200);
  const blocked = await write(a, 1);
  assert.equal(blocked.status, 429);
  assert.equal(blocked.headers.get("Retry-After"), "10");
  assert.equal((await (await f.call("/state", { user: a })).json()).revision, 1);
  assert.equal((await write(b, 0)).status, 200);
  assert.equal((await f.call("/conversations?view=index", { user: a })).status, 200);
  assert.equal((await f.call("/conversations?view=qa", { user: a })).status, 429);
  assert.equal((await f.call("/conversations", { user: b })).status, 200);
  const path = "/conversations/t1-01";
  assert.equal((await f.call(path, { user: a, method: "PUT", body: { revision: 0, turns: [turn] } })).status, 200);
  assert.equal((await f.call(path, { user: a, method: "DELETE", body: { revision: 1 } })).status, 200);
  const input = { user: a, method: "POST", body: {
    importId: "import-one", revision: 1, changes: [{ path: ["notes", "t1-01"], after: { exists: true, value: "new" } }],
  } };
  assert.equal((await f.call("/state/import", input)).status, 200);
  assert.equal((await f.call("/state/import", input)).status, 429);
  assert.equal((await f.call("/logout", { user: a, method: "POST" })).status, 200);
});

test("malformed records cannot replace a valid practice and mock snapshot or create import receipts", async t => {
  const f = await fixture();
  t.after(f.close);
  const user = await f.user();
  const attempt = {
    id: "exam12", round: 12, startedAt: 10, deadline: 100, submittedAt: 80, index: 3,
    answers: { "r12-01": { answer_1: "12" } }, code: {}, memo: "복습", flags: {},
    files: { "r12-04": { columns: ["pred"], rows: [{ pred: "1" }] } },
    retries: { "r12-01": { code: "print(1)", bestEarned: 3, grade: {
      earned: 0, details: [{ key: "answer_1", label: "답", correct: false, actual: null, expected: 5 }],
    } } },
  };
  const mock = data => ({ completed: { 12: { ...attempt, ...data } }, retryMarks: {}, retryMarkTimes: {} });
  const valid = {
    ...state, mockExam: mock({}), answers: { "t1-01": { result: "0.2" } },
    progress: { "t1-01": { passed: true, attempts: 1, at: new Date().toISOString(), score: 100, retryMarked: true } },
  };
  const save = (revision, changes) => f.call("/state", { user, method: "PUT", body: { revision, state: { ...valid, ...changes } } });
  assert.equal((await save(0, {})).status, 200);
  for (const invalid of [
    { selected: ["t1-01"] }, { answers: { "t1-01": { result: [1] } } },
    { progress: { "t1-01": { attempts: -1 } } }, { progress: { "t1-01": { passed: "false" } } },
    { progress: { "t1-01": { score: 101 } } }, { progress: { "t1-01": { other: true } } },
    { mockExam: mock({ index: 6 }) }, { mockExam: mock({ memo: {} }) },
    { mockExam: mock({ files: { "r12-04": {} } }) },
    { mockExam: mock({ files: { "r12-04": { columns: ["pred"], rows: [{ wrong: "0" }] } } }) },
    { mockExam: mock({ retries: { "r12-04": { grade: { earned: 5, metric: 1 } } } }) },
    { mockExam: mock({ retries: { "r12-01": { grade: { details: [{}], metric: "bad" } } } }) },
  ]) assert.equal((await save(1, invalid)).status, 400);
  const changes = [{ path: ["progress", "t1-01", "attempts"], after: { exists: true, value: -1 } }];
  for (const importId of ["invalid-import", ["invalid-import"]]) {
    const response = await f.call("/state/import", { user, method: "POST", body: { revision: 1, importId, changes } });
    assert.equal(response.status, 400);
  }
  let nested = "field";
  for (let i = 0; i < 30; i++) nested = [nested];
  assert.equal((await f.call("/state/import", { user, method: "POST",
    body: { revision: 1, importId: "too-deep", changes, extra: nested } })).status, 400);
  assert.equal((await f.db.prepare("SELECT COUNT(*) n FROM guest_imports").first()).n, 0);
  const saved = await (await f.call("/state", { user })).json();
  assert.equal(saved.revision, 1);
  assert.deepEqual(saved.state, valid);
});

test("IP limits cover the session, OAuth callback, AI recovery and replay while preserving cancellation and logout", async t => {
  const f = await fixture({}, {
    ratelimits: { RECORD_LIMITER: { namespace_id: "1652078107", simple: { limit: 1, period: 10 } } },
  });
  t.after(f.close);
  const user = await f.user(), input = aiBody();
  const headers = { "CF-Connecting-IP": "192.0.2.10" };
  const read = path => f.call(path, { user, headers });
  gemini(f);
  assert.equal((await f.call("/session", { headers: { ...headers, "Sec-Fetch-Site": "cross-site" } })).status, 403);
  assert.equal((await read("/session")).status, 200);
  const throttled = await f.call("/session", { headers, cookie: "__Host-bigbungi-saas=unrelated" });
  assert.equal(throttled.status, 429);
  assert.equal(throttled.headers.get("Retry-After"), "10");
  assert.equal((await f.call("/session", { user, headers: { "CF-Connecting-IP": "192.0.2.11" } })).status, 200);
  const callback = () => f.call("/auth/google/callback", {
    headers: { ...headers, "Sec-Fetch-Site": "cross-site" }, redirect: "manual",
  });
  assert.equal((await callback()).status, 302);
  assert.equal((await callback()).status, 429);
  const send = () => f.call("/ai", { user, headers, method: "POST", body: input });
  assert.equal((await send()).status, 200);
  assert.equal((await send()).status, 429);
  assert.equal((await read("/ai/" + input.requestId)).status, 200);
  assert.equal((await read("/ai/different-id")).status, 429);
  assert.equal((await f.call("/ai/" + input.requestId + "/cancel", { user, headers, method: "POST" })).status, 200);
  assert.equal((await read("/state")).status, 200);
  assert.equal((await f.call("/logout", { user, headers, method: "POST" })).status, 200);
});

test("unexpected platform errors with a status never expose diagnostics", async () => {
  const response = await worker.fetch(new Request(origin + "/api/session", {
    headers: { Cookie: "__Host-bigbungi-saas=fixture" },
  }), { APP_ORIGIN: origin, RECORD_LIMITER: { limit: () => ({ success: true }) }, DB: { prepare() {
    throw Object.assign(new Error("private diagnostic"), { status: 502 });
  } } });
  assert.equal(response.status, 500);
  assert.doesNotMatch(await response.text(), /private diagnostic/);
});
