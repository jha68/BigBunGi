import { randomUUID } from "node:crypto";
import { test } from "node:test";
import assert from "node:assert/strict";
import { homeAnswer, makeHomeAnswer, verifyHomeAI } from "../home-ai.mjs";
import { AI_TRANSFER_VERSION } from "../../shared/service-policy.mjs";
import { STUDY_INPUT_TARGET, studyTokenEstimate } from "../../shared/study-filters.mjs";
import { fixture, turn } from "./helpers.mjs";

const features = { AI_ENABLED: "false", HOME_AI_ENABLED: "true", OPENAI_API_KEY: "server-only-openai" };
const balance = (f, user) => f.call("/session", { user }).then(r => r.json()).then(r => r.entitlements.total);
const ask = (f, user, body) => f.call("/ai", { user, method: "POST", body });
const studyBody = () => ({
  transferVersion: AI_TRANSFER_VERSION, transferProvider: "openai",
  requestId: randomUUID(), conversationId: "home", epoch: 0, task: "study-filtered",
  question: "이 강조 내용 요약해 줘",
  context: { documents: [{ id: "t1-02", title: "누락값 연습", source: "highlights", text: "강조한 구절" }] },
});

test("the old unmetered routing endpoint is unavailable even when Home AI is enabled", async t => {
  const f = await fixture(features);
  t.after(f.close);
  const user = await f.user();
  const reply = await f.call("/ai/study/route", { user, method: "POST", body: { question: "요약" } });
  assert.equal(reply.status, 404);
  assert.deepEqual((await (await f.call("/health")).json()).features, { ai: false, homeAI: true, payments: false });
});

test("home rejects excluded or ambiguous sources before reserving capacity or transferring documents", async t => {
  const f = await fixture(features);
  t.after(f.close);
  const user = await f.user();
  const question = "이전 대화는 제외하고 노트만 요약해 줘";
  const note = { id: "t1-01", title: "연습", source: "notes", text: "선택한 노트" };
  const dialogue = { ...note, source: "qa", text: "제외한 대화" };
  const provider = f.mock.get("https://api.openai.com");
  let sent;
  provider.intercept({ path: "/v1/responses", method: "POST" }).reply(200, async req => {
    sent = JSON.parse((await new Response(req.body).json()).input);
    return JSON.stringify({ status: "completed", output: [{ type: "message", content: [{ type: "output_text", text: "요약" }] }] });
  });
  const request = (question, documents) => ask(f, user, { ...studyBody(), question, context: { documents } });
  assert.equal((await request(question, [note, dialogue])).status, 400);
  assert.equal((await request("개인 정보는 빼고 노트만 요약", [note])).status, 400);
  assert.equal(sent, undefined);
  assert.equal(await f.db.prepare("SELECT 1 FROM ai_requests").first(), null);
  assert.equal(await f.db.prepare("SELECT 1 FROM ai_provider_budget").first(), null);
  assert.equal((await request(question, [note])).status, 200);
  assert.deepEqual(sent.records, [{ ...note, source: "풀이 노트" }]);
});

test("filtered Home AI generates with only specified documents and debits a completed request once", async (t) => {
  const f = await fixture(features);
  t.after(f.close);
  const user = await f.user(), other = await f.user(), input = studyBody();
  const provider = f.mock.get("https://api.openai.com");
  let generated;
  provider.intercept({ path: "/v1/responses", method: "POST", headers: { authorization: "Bearer server-only-openai" } })
    .reply(200, async (request) => {
      generated = await new Response(request.body).json();
      return JSON.stringify({ status: "completed", output: [{ type: "message", content: [{ type: "output_text", text: "강조 요약" }] }] });
    });
  assert.equal((await ask(f, user, { ...input, conversationId: "t1-02" })).status, 400);
  assert.equal((await ask(f, user, { ...input, context: { documents: [null] } })).status, 400);
  const first = await ask(f, user, input);
  assert.equal(first.status, 200, await first.clone().text());
  const response = await first.json();
  assert.equal(response.text, "강조 요약");
  assert.deepEqual(await (await ask(f, user, input)).json(), { ...response, status: "succeeded", replayed: true });
  assert.equal((await (await f.call("/ai/" + input.requestId, { user: other })).json()).status, "new");
  assert.equal(generated.model, "gpt-6-luna");
  assert.equal(generated.store, false);
  assert.deepEqual(JSON.parse(generated.input), { question: input.question, records: [{
    ...input.context.documents[0], source: "형광펜 구절",
  }] });
  assert.equal(await balance(f, user), 99);

  provider.intercept({ path: "/v1/responses", method: "POST" }).reply(200, { status: "incomplete", output: [] });
  assert.equal((await ask(f, user, studyBody())).status, 502);
  assert.equal(await balance(f, user), 99);
});

test("study conversations expose an ID-only index or selected snippets for the authenticated user", async (t) => {
  const f = await fixture(features);
  t.after(f.close);
  const user = await f.user(), other = await f.user();
  const studyScope = { selection: { action: "collect", filters: { scopes: ["mock"], sources: ["highlights"] } }, ids: ["r12-01"] };
  const write = (user, id, entry) => f.call("/conversations/" + id, {
    user, method: "PUT", body: { revision: 0, epoch: 0, turns: [entry] },
  });
  assert.equal((await write(user, "home", { ...turn, studyScope })).status, 200);
  assert.equal((await write(user, "t1-01", { ...turn, studyScope })).status, 400);
  assert.equal((await write(user, "t1-01", turn)).status, 200);
  assert.equal((await write(user, "r12-01", turn)).status, 200);
  assert.equal((await write(other, "r12-02", { ...turn, question: "다른 사용자 질문" })).status, 200);
  const read = (path) => f.call("/conversations" + path, { user }).then(r => r.json());
  assert.deepEqual((await read("/home")).turns[0].studyScope, studyScope);
  const { records } = await read("?scope=all&view=index&ids=r12-01,r12-02");
  assert.equal(records.length, 1);
  assert.equal(records[0].id, "r12-01");
  assert.deepEqual(records[0].turnIds, [turn.id]);
  assert.equal(records[0].questions, undefined);
  assert.equal((await read("?scope=all&view=qa&ids=r12-01")).records[0].questions[0].answer, turn.answer);
  assert.deepEqual((await read("")).records.map(({ id }) => id), ["t1-01"]);
});

test("a whole summary carries every record through chunking and completes with one debit", async (t) => {
  const f = await fixture(features);
  t.after(f.close);
  const user = await f.user(), input = studyBody();
  input.context.whole = true;
  input.context.documents = [1, 2, 3].map((n) => ({
    id: `t1-0${n}`, title: `연습 노트 ${n}`, source: "notes", text: `기록 ${n} 내용을 모두 기록했습니다. `.repeat(160),
  }));
  const groups = [], provider = f.mock.get("https://api.openai.com");
  let summaries, failGroup = false;
  provider.intercept({ path: "/v1/responses", method: "POST" }).reply(200, async (request) => {
    const { input, max_output_tokens } = await new Response(request.body).json();
    const { records } = JSON.parse(input);
    if (failGroup && max_output_tokens === 600) return JSON.stringify({ status: "incomplete" });
    if (max_output_tokens === 600) groups.push(...records);
    else summaries = records;
    const text = max_output_tokens === 600 ? records.map(({ id }) => id).join(" ") : "전체 노트 요약";
    return JSON.stringify({ status: "completed", output: [{ type: "message", content: [{ type: "output_text", text }] }] });
  }).persist();
  const response = await ask(f, user, input);
  assert.equal(response.status, 200, await response.clone().text());
  assert.equal((await response.json()).text, "전체 노트 요약");
  const calls = groups.length;
  assert.equal((await (await ask(f, user, input)).json()).replayed, true);
  assert.equal(groups.length, calls);
  assert.ok(summaries.length > 1);
  for (const document of input.context.documents) {
    const parts = groups.filter(({ id }) => id === document.id);
    assert.equal(parts.reduce((sum, { text }) => sum + text.length, 0), document.text.length);
    assert.ok(summaries.some((text) => text.includes(document.id)));
  }
  assert.equal(await balance(f, user), 99);
  failGroup = true;
  assert.equal((await ask(f, user, { ...input, requestId: randomUUID() })).status, 502);
  assert.equal(await balance(f, user), 99);
});

const longSummary = () => makeHomeAnswer("전체 학습 자료를 정리해 주세요.", {
  whole: true,
  documents: [
    { id: "t1-01", title: "코드", source: "notes", text: "df.dropna(axis=1)\n".repeat(1800) },
    { id: "t1-02", title: "실행 결과", source: "qa", text: "결측값을 처리합니다. 🐍\n".repeat(1000) },
    { id: "t1-03", title: "인용", source: "highlights", text: '"\n\\'.repeat(1500) },
  ],
});
const completed = text => Response.json({
  status: "completed", output: [{ type: "message", content: [{ type: "output_text", text }] }],
});

test("whole summaries preserve Unicode, budget escaped JSON and synthesize in source order with at most three calls active", async t => {
  const payload = longSummary();
  const groups = [];
  let active = 0, peak = 0, summaries;
  t.mock.method(globalThis, "fetch", async (_url, { body }) => {
    const { input, max_output_tokens } = JSON.parse(body);
    const { records } = JSON.parse(input);
    if (max_output_tokens !== 600) {
      summaries = records;
      return completed("완료");
    }
    assert.ok(studyTokenEstimate(input) <= STUDY_INPUT_TARGET);
    const index = groups.push(records) - 1;
    peak = Math.max(peak, ++active);
    // Complete the first group after its successors.
    await Promise.resolve();
    if (index === 0) await new Promise(resolve => setImmediate(resolve));
    active--;
    return completed(String(index));
  });
  const checks = [];
  const checkActive = async () => { checks.push(groups.length); return true; };
  assert.equal(await homeAnswer("test-key", payload, new AbortController().signal, checkActive), "완료");
  assert.equal(peak, 3);
  assert.ok(groups.length <= 11, "avoid redundant calls for the long ASCII code sample");
  assert.deepEqual(checks, Array.from({ length: Math.ceil(groups.length / 3) },
    (_, index) => Math.min((index + 1) * 3, groups.length)));
  assert.deepEqual(summaries, groups.map((_, i) => String(i)));
  for (const { text, ...metadata } of payload.documents) {
    const parts = groups.flat().filter(({ id }) => id === metadata.id);
    assert.equal(parts.map(part => part.text).join(""), text);
    for (const { text: part, ...source } of parts) {
      assert.ok(part.isWellFormed());
      assert.deepEqual(source, metadata);
    }
  }
});

for (const [action, expectedStatus] of [["cancellation", 409], ["deletion", 410], ["withdrawal", 403]]) {
  test(`a whole summary stops before the next transfer after ${action} without a debit`, async t => {
    const deleting = action === "deletion";
    const f = await fixture(features);
    t.after(f.close);
    const user = await f.user(), input = studyBody();
    input.context.whole = true;
    input.context.documents[0].text = "복습".repeat(deleting ? 1600 : 6000);
    const calls = [], started = Promise.withResolvers(), release = Promise.withResolvers();
    f.mock.get("https://api.openai.com").intercept({ path: "/v1/responses", method: "POST" })
      .reply(200, async ({ body }) => {
        calls.push((await new Response(body).json()).max_output_tokens);
        started.resolve();
        await release.promise;
        return completed("중간 요약").text();
      }).persist();
    const pending = ask(f, user, input);
    try {
      await Promise.race([started.promise, pending.then(response => assert.fail(`AI returned ${response.status} before provider`))]);
      const stop = {
        deletion: () => f.call("/conversations/home", { user, method: "DELETE", body: { revision: 0, epoch: 0 } }),
        withdrawal: () => f.call("/ai-consent", { user, method: "DELETE", body: { provider: "openai" } }),
        cancellation: () => f.call(`/ai/${input.requestId}/cancel`, { user, method: "POST", body: {} }),
      };
      const stopped = await stop[action]();
      assert.equal(stopped.status, 200);
    } finally {
      release.resolve();
    }
    assert.equal((await pending).status, expectedStatus);
    assert.deepEqual(calls, Array(deleting ? 2 : 3).fill(600));
    assert.equal(await balance(f, user), 100);
  });
}

for (const timeout of [false, true]) {
  test(`whole summary ${timeout ? "timeout" : "failure"} aborts sibling calls and skips queued work and synthesis`, async t => {
    const controller = new AbortController();
    const signals = [];
    t.mock.method(globalThis, "fetch", async (_url, { signal }) => {
      signals.push(signal);
      if (!timeout && signals.length === 1) return Response.json({ status: "incomplete" });
      return new Promise((_, reject) => signal.addEventListener("abort", () => reject(signal.reason), { once: true }));
    });
    const result = homeAnswer("test-key", longSummary(), controller.signal);
    if (timeout) controller.abort(new DOMException("time limit", "TimeoutError"));
    await assert.rejects(result, timeout ? { name: "TimeoutError" } : /incomplete/);
    assert.equal(signals.length, 3);
    assert.ok(signals.every(signal => signal.aborted));
  });
}

test("deployment reports the failing provider endpoint and status without leaking API errors", async (t) => {
  const fetcher = t.mock.method(globalThis, "fetch", async () =>
    Response.json({ error: { code: "insufficient_quota", message: "sensitive key or input" } }, { status: 429 }));
  await assert.rejects(verifyHomeAI("test-key"), {
    message: "OpenAI /v1/responses check failed for gpt-6-luna (HTTP 429 insufficient_quota).",
  });
  fetcher.mock.mockImplementation(async () =>
    Response.json({ error: { code: "secret-input", message: "sensitive key or input" } }, { status: 403 }));
  await assert.rejects(verifyHomeAI("test-key"), {
    message: "OpenAI /v1/responses check failed for gpt-6-luna (HTTP 403).",
  });
});
