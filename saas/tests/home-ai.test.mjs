import { randomUUID } from "node:crypto";
import { test } from "node:test";
import assert from "node:assert/strict";
import { verifyHomeAI } from "../home-ai.mjs";
import { aiBody, fixture, turn } from "./helpers.mjs";

const features = { AI_ENABLED: "false", HOME_AI_ENABLED: "true", OPENAI_API_KEY: "server-only-openai" };
const choice = (name, value) => ({ name, type: "choice", choice: value });
const predicate = (name, probability) => ({ name, type: "predicate", probability });
const balance = (f, user) => f.call("/session", { user }).then(r => r.json()).then(r => r.entitlements.total);
const ask = (f, user, body) => f.call("/ai", { user, method: "POST", body });
const studyBody = () => ({
  requestId: randomUUID(), conversationId: "home", epoch: 0, task: "study-filtered",
  question: "이 강조 내용 요약해 줘",
  context: { documents: [{ id: "t1-02", title: "누락값 연습", source: "highlights", text: "강조한 구절" }] },
});

test("home decisions receive only the question and are independent of Gemini and credits", async (t) => {
  const f = await fixture(features);
  t.after(f.close);
  const user = await f.user();
  const question = "1유형 02번에서 다시 풀기로 표시했고 AI에게 질문했던 문제의 형광펜 요약";
  let providerRequest;
  f.mock.get("https://api.openai.com").intercept({ path: "/v1/decisions", method: "POST" })
    .reply(200, async (request) => {
      providerRequest = await new Response(request.body).json();
      return JSON.stringify({ answers: [
        choice("action", "answer"), choice("scope", "unspecified"), choice("retry", "yes"),
        choice("asked", "yes"), predicate("type1", 0.99), predicate("highlights", 0.96), predicate("qa", 0.2),
      ] });
    });
  const route = (user, body = { question, notes: "보내면 안 되는 노트" }) =>
    f.call("/ai/study/route", { user, method: "POST", body });
  assert.equal((await route()).status, 401);
  assert.equal((await route(user, { question: 42 })).status, 400);
  const reply = await route(user);
  assert.equal(reply.status, 200, await reply.clone().text());
  assert.deepEqual(await reply.json(), { action: "answer", filters: {
    problemIds: ["t1-02"], scopes: ["type1"], retry: true, asked: true, sources: ["highlights"],
  }, whole: false, followUp: false });
  assert.equal(providerRequest.model, "gpt-6-luna");
  assert.equal(providerRequest.input, question);
  assert.deepEqual(Object.keys(providerRequest).sort(), ["input", "model", "questions"]);
  assert.equal(await balance(f, user), 10);
  assert.equal((await ask(f, user, aiBody())).status, 503);
  assert.deepEqual((await (await f.call("/health")).json()).features, { ai: false, homeAI: true, payments: true });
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
  assert.equal(await balance(f, user), 9);

  provider.intercept({ path: "/v1/responses", method: "POST" }).reply(200, { status: "incomplete", output: [] });
  assert.equal((await ask(f, user, studyBody())).status, 502);
  assert.equal(await balance(f, user), 9);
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
  let summaries;
  provider.intercept({ path: "/v1/responses", method: "POST" }).reply(200, async (request) => {
    const { input, max_output_tokens } = await new Response(request.body).json();
    const { records } = JSON.parse(input);
    if (max_output_tokens === 600) groups.push(...records);
    else summaries = records;
    const text = max_output_tokens === 600 ? records.map(({ id }) => id).join(" ") : "전체 노트 요약";
    return JSON.stringify({ status: "completed", output: [{ type: "message", content: [{ type: "output_text", text }] }] });
  }).persist();
  const response = await ask(f, user, input);
  assert.equal(response.status, 200, await response.clone().text());
  assert.equal((await response.json()).text, "전체 노트 요약");
  assert.ok(summaries.length > 1);
  for (const document of input.context.documents) {
    const parts = groups.filter(({ id }) => id === document.id);
    assert.equal(parts.reduce((sum, { text }) => sum + text.length, 0), document.text.length);
    assert.ok(summaries.some((text) => text.includes(document.id)));
  }
  assert.equal(await balance(f, user), 9);
});

test("deployment reports the failing provider endpoint and status without leaking API errors", async (t) => {
  const fetcher = t.mock.method(globalThis, "fetch", async () =>
    Response.json({ error: { code: "insufficient_quota", message: "sensitive key or input" } }, { status: 429 }));
  await assert.rejects(verifyHomeAI("test-key"), {
    message: "OpenAI /v1/decisions check failed for gpt-6-luna (HTTP 429 insufficient_quota).",
  });
  fetcher.mock.mockImplementation(async (url) => url.endsWith("/decisions")
    ? Response.json({ answers: [choice("action", "answer")] })
    : Response.json({ error: { code: "secret-input", message: "sensitive key or input" } }, { status: 403 }));
  await assert.rejects(verifyHomeAI("test-key"), {
    message: "OpenAI /v1/responses check failed for gpt-6-luna (HTTP 403).",
  });
});
