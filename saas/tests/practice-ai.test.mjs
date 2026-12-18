import { test } from "node:test";
import assert from "node:assert/strict";
import worker from "../worker.mjs";
import { generate } from "../ai-generation.mjs";
import { features } from "../features.mjs";
import { PRACTICE_AI_MODEL } from "../practice-ai.mjs";
import { verifyPracticeAI } from "../verify-practice-ai.mjs";
import { aiBody, fixture, origin } from "./helpers.mjs";
import { AI_ACCOUNT_LIMIT } from "../../shared/ai-limits.mjs";

const completion = (text, reason = "stop") => ({ choices: [{ message: { content: text }, finish_reason: reason }] });
const workerAi = (f, run) => ({
  RECORD_LIMITER: { limit: async () => ({ success: true }) },
  AI_GENERATION_LIMITER: { limit: async () => ({ success: true }) },
  ...f.bindings, DB: f.db, AI_ENABLED: "true", AI_PROVIDER: "workers-ai", GEMINI_API_KEY: "", PRACTICE_AI: { run },
});
const requestFor = (input) => new Request(origin + "/api/ai", {
  method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...input, transferProvider: "workers-ai" }),
});

test("deployment checks questions, notes and Home AI and removes the temporary account and credits", async (t) => {
  const f = await fixture({ HOME_AI_ENABLED: "true", OPENAI_API_KEY: "server-only-openai" });
  t.after(f.close);
  const realUser = await f.user();
  const requests = [];
  const env = workerAi(f, async (model, input) => {
    requests.push({ model, input });
    return completion(requests.length === 1 ? "df.isna()로 결측값 여부를 확인합니다." : "Q. 결측값 확인\nA. df.isna()를 씁니다.");
  });
  let homeInput;
  f.mock.get("https://api.openai.com").intercept({ path: "/v1/responses", method: "POST" })
    .reply(200, async request => {
      homeInput = await new Response(request.body).json();
      return JSON.stringify({
        status: "completed", output: [{ type: "message", content: [{ type: "output_text", text: "결측값 찾기" }] }],
      });
    });
  const read = (url, init) => {
    assert.equal(new URL(url).origin, origin);
    assert.equal(init.redirect, "manual");
    assert.equal(init.cache, "no-store");
    return init.body && JSON.parse(init.body).task !== "study-filtered"
      ? worker.fetch(new Request(url, init), env)
      : f.mf.dispatchFetch(url, init);
  };
  const sql = async (batch) => f.db.batch(batch.split(";").filter((s) => s.trim()).map((s) => f.db.prepare(s.trim())));
  await verifyPracticeAI(origin, sql, read, { home: true });
  assert.deepEqual(features(env), { ai: true, payments: false, homeAI: true, practiceAiProvider: "workers-ai" });
  assert.deepEqual(features({ ...env, PRACTICE_AI: null }), { ai: false, payments: false, homeAI: true });
  assert.deepEqual(requests.map(({ model }) => model), [PRACTICE_AI_MODEL, PRACTICE_AI_MODEL]);
  assert.ok(requests.every(({ input }) => input.store === false));
  assert.ok(requests.every(({ input }) => input.chat_template_kwargs.enable_thinking === false &&
    Number.isSafeInteger(input.max_completion_tokens) && input.max_completion_tokens > 0));
  assert.equal(homeInput.store, false);
  assert.match(homeInput.input, /pandas로 누락값/);
  const providerData = JSON.stringify({ requests, homeInput });
  assert.doesNotMatch(providerData, /deploy-check-|bigbungi-saas|server-only/);
  assert.ok(!providerData.includes(realUser.id));
  assert.match(requests[0].input.messages.at(-1).content, /df\.isna\(\)/);
  assert.match(requests[1].input.messages[0].content, /각 대화를 순서대로/);
  assert.match(requests[1].input.messages.at(-1).content, /df\.isna\(\)로 결측값/);
  assert.deepEqual((await f.db.prepare("SELECT id FROM users").all()).results, [{ id: realUser.id }]);
  assert.equal((await f.db.prepare("SELECT COUNT(*) n FROM ai_requests").first()).n, 0);
  assert.equal((await f.db.prepare("SELECT COUNT(*) n FROM sessions").first()).n, 1);
  assert.deepEqual((await f.db.prepare("SELECT provider,calls FROM ai_provider_budget ORDER BY provider").all()).results,
    [{ provider: "home", calls: 1 }, { provider: "practice", calls: 2 }]);
});

test("home-only deployment checks clean up on failure and hide credentials and response contents", async t => {
  const f = await fixture();
  t.after(f.close);
  let credential;
  const sql = async batch => {
    if (credential) assert.ok(!batch.includes(credential));
    return f.db.batch(batch.split(";").filter(s => s.trim()).map(s => f.db.prepare(s.trim())));
  };
  for (const status of [200, 502]) {
    const read = async (url, init) => {
      if (url === origin + "/api/ai-consent") return Response.json({ providers: ["openai"] });
      assert.equal(url, origin + "/api/ai");
      assert.equal(JSON.parse(init.body).task, "study-filtered");
      credential = init.headers.Cookie.split("=")[1];
      return new Response("secret text: " + credential, { status });
    };
    await assert.rejects(verifyPracticeAI(origin, sql, read, { practice: false, home: true }), error =>
      error.message.includes("study-filtered") && !error.message.includes("secret") && !error.message.includes(credential));
    for (const table of ["users", "sessions", "credit_grants"])
      assert.equal((await f.db.prepare(`SELECT COUNT(*) n FROM ${table}`).first()).n, 0);
  }
});

test("Workers AI partial responses are not charged, and legacy home requests are rejected before generation", async (t) => {
  const f = await fixture();
  t.after(f.close);
  const user = await f.user();
  const result = [completion("잘린 답변", "length"), { response: "완료 답변", usage: { completion_tokens: 10 } }];
  const env = workerAi(f, () => Promise.resolve(result.shift()));
  await assert.rejects(generate(requestFor({ ...aiBody(), task: "study", conversationId: "home" }), env, user.id), { status: 400 });
  assert.equal(result.length, 2);
  const partial = await generate(requestFor(aiBody()), env, user.id);
  assert.equal(partial.status, 502);
  assert.equal((await (await f.call("/session", { user })).json()).entitlements.total, AI_ACCOUNT_LIMIT);
  const input = aiBody();
  const complete = await generate(requestFor(input), env, user.id);
  assert.equal((await complete.json()).text, "완료 답변");
  const replay = await generate(requestFor(input), env, user.id);
  const recovered = await (await f.call("/ai/" + input.requestId, { user })).json();
  assert.deepEqual(recovered, { status: "succeeded", text: "완료 답변", truncated: false, requestId: input.requestId });
  assert.deepEqual(await replay.json(), { ...recovered, replayed: true });
  assert.equal((await (await f.call("/session", { user })).json()).entitlements.total, AI_ACCOUNT_LIMIT - 1);
});
