import { test } from "node:test";
import assert from "node:assert/strict";
import { generate } from "../ai-generation.mjs";
import { features } from "../features.mjs";
import { PRACTICE_AI_MODEL } from "../practice-ai.mjs";
import { verifyPracticeAI } from "../verify-practice-ai.mjs";
import { aiBody, fixture, origin } from "./helpers.mjs";

const completion = (text, reason = "stop") => ({ choices: [{ message: { content: text }, finish_reason: reason }] });
const workerAi = (f, run) => ({
  AI_GENERATION_LIMITER: { limit: async () => ({ success: true }) },
  ...f.bindings, DB: f.db, AI_ENABLED: "true", AI_PROVIDER: "workers-ai", GEMINI_API_KEY: "", PRACTICE_AI: { run },
});
const requestFor = (input) => new Request(origin + "/api/ai", {
  method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(input),
});

test("practice deployment check exercises both model tasks and removes its temporary account and credits", async (t) => {
  const f = await fixture({ PAYMENTS_ENABLED: "false" });
  t.after(f.close);
  const realUser = await f.user();
  const requests = [];
  const env = workerAi(f, async (model, input) => {
    requests.push({ model, input });
    return completion(requests.length === 1 ? "df.isna()로 결측값 여부를 확인합니다." : "Q. 결측값 확인\nA. df.isna()를 씁니다.");
  });
  const read = (url, init) => url.endsWith("/api/ai")
    ? generate(new Request(url, init), env, init.headers["X-BigBunGi-Account"])
    : f.mf.dispatchFetch(url, init);
  const sql = async (batch) => f.db.batch(batch.split(";").filter((s) => s.trim()).map((s) => f.db.prepare(s.trim())));
  await verifyPracticeAI(origin, sql, read);
  assert.deepEqual(features(env), { ai: true, payments: false, practiceAiProvider: "workers-ai" });
  assert.deepEqual(features({ ...env, PRACTICE_AI: null }), { ai: false, payments: false });
  assert.deepEqual(requests.map(({ model }) => model), [PRACTICE_AI_MODEL, PRACTICE_AI_MODEL]);
  assert.ok(requests.every(({ input }) => input.store === false));
  assert.match(requests[0].input.messages.at(-1).content, /df\.isna\(\)/);
  assert.match(requests[1].input.messages[0].content, /각 대화를 순서대로/);
  assert.match(requests[1].input.messages.at(-1).content, /df\.isna\(\)로 결측값/);
  assert.deepEqual((await f.db.prepare("SELECT id FROM users").all()).results, [{ id: realUser.id }]);
  assert.equal((await f.db.prepare("SELECT COUNT(*) n FROM ai_requests").first()).n, 0);
  assert.equal((await f.db.prepare("SELECT COUNT(*) n FROM sessions").first()).n, 1);
});

test("Workers AI partial responses are not charged, and legacy home requests are rejected before generation", async (t) => {
  const f = await fixture({ PAYMENTS_ENABLED: "false" });
  t.after(f.close);
  const user = await f.user();
  const result = [completion("잘린 답변", "length"), { response: "완료 답변", usage: { completion_tokens: 10 } }];
  const env = workerAi(f, () => Promise.resolve(result.shift()));
  await assert.rejects(generate(requestFor({ ...aiBody(), task: "study", conversationId: "home" }), env, user.id), { status: 503 });
  assert.equal(result.length, 2);
  const partial = await generate(requestFor(aiBody()), env, user.id);
  assert.equal(partial.status, 502);
  assert.equal((await (await f.call("/session", { user })).json()).entitlements.total, 10);
  const input = aiBody();
  const complete = await generate(requestFor(input), env, user.id);
  assert.equal((await complete.json()).text, "완료 답변");
  const replay = await generate(requestFor(input), env, user.id);
  const recovered = await (await f.call("/ai/" + input.requestId, { user })).json();
  assert.deepEqual(recovered, { status: "succeeded", text: "완료 답변", truncated: false, requestId: input.requestId });
  assert.deepEqual(await replay.json(), { ...recovered, replayed: true });
  assert.equal((await (await f.call("/session", { user })).json()).entitlements.total, 9);
});
