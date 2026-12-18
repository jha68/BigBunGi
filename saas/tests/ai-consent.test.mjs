import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import { generate } from "../ai-generation.mjs";
import { AI_TRANSFER_VERSION } from "../../shared/service-policy.mjs";
import { aiBody, fixture, gemini, origin, timestamp, turn } from "./helpers.mjs";

const enabled = { HOME_AI_ENABLED: "true", OPENAI_API_KEY: "mock" };
const fresh = f => f.user(undefined, { consent: false });
const consent = (f, user, provider, extra = {}) => f.call("/ai-consent", {
  user, method: "POST", body: { provider, version: AI_TRANSFER_VERSION, agreed: true, ...extra },
});
const withdraw = (f, user, provider) => f.call("/ai-consent", { user, method: "DELETE", body: { provider } });
const ask = (f, user, body) => f.call("/ai", { user, method: "POST", body });
const providers = async (f, user) => (await (await f.call("/ai-consent", { user })).json()).providers;

test("only an explicit current opt-in for a configured provider is accepted for the signed-in account", async t => {
  const f = await fixture(enabled);
  t.after(f.close);
  const a = await fresh(f), b = await fresh(f);
  assert.equal((await f.call("/ai-consent")).status, 401);
  assert.equal((await f.call("/ai-consent", { user: a, cookie: b.cookie })).status, 409);
  const body = { provider: "gemini", version: AI_TRANSFER_VERSION, agreed: true };
  for (const method of ["POST", "DELETE"]) {
    assert.equal((await f.call("/ai-consent", { method, body, user: a, cookie: b.cookie })).status, 409);
    assert.equal((await f.call("/ai-consent", { method, body, user: a, headers: { Origin: "https://other.example" } })).status, 403);
  }
  assert.equal((await consent(f, a, "gemini", { version: "previous" })).status, 409);
  assert.equal((await consent(f, a, "workers-ai")).status, 409);
  assert.equal((await consent(f, a, ["openai"])).status, 400);
  for (const agreed of [false, "true", 1, undefined])
    assert.equal((await consent(f, a, "openai", { agreed })).status, 400);
  assert.deepEqual(await providers(f, a), []);
  const start = timestamp();
  assert.deepEqual(await (await consent(f, a, "openai")).json(), { providers: ["openai"] });
  const record = await f.db.prepare("SELECT * FROM ai_transfer_consents").first();
  assert.deepEqual(record, { user_id: a.id, provider: "openai", version: AI_TRANSFER_VERSION, accepted_at: record.accepted_at });
  assert.ok(record.accepted_at >= start && record.accepted_at <= timestamp());
  assert.deepEqual(await providers(f, b), []);
  await f.db.prepare("UPDATE ai_transfer_consents SET accepted_at=12345").run();
  await consent(f, a, "openai");
  assert.equal((await f.db.prepare("SELECT accepted_at FROM ai_transfer_consents").first()).accepted_at, 12345);
  assert.deepEqual(await (await consent(f, a, "gemini")).json(), { providers: ["gemini", "openai"] });
  assert.deepEqual(await (await withdraw(f, a, "openai")).json(), { providers: ["gemini"] });
  assert.deepEqual(await (await withdraw(f, a, "openai")).json(), { providers: ["gemini"] });
  assert.equal((await f.db.prepare("SELECT provider FROM ai_transfer_consents WHERE provider='openai'").first()), null);
});

test("missing, withdrawn, stale and mismatched consent cannot invoke AI, consume quota or block recovery", async t => {
  const f = await fixture(enabled);
  t.after(f.close);
  const user = await fresh(f), other = await fresh(f);
  let calls = 0;
  gemini(f, { beforeReply: () => { calls++; } }).persist();
  const question = aiBody();
  const home = { ...aiBody(), transferProvider: "openai", task: "study-filtered", conversationId: "home",
    context: { documents: [{ id: "t1-01", title: "복습", source: "notes", text: "예시" }] } };
  await consent(f, other, "gemini");
  for (const input of [question, home, { ...aiBody(), task: "notes", history: [turn] }])
    assert.equal((await ask(f, user, input)).status, 403);
  await consent(f, user, "gemini");
  assert.equal((await ask(f, user, home)).status, 403);
  await consent(f, user, "openai");
  for (const extra of [
    { transferProvider: "openai" }, { transferProvider: undefined },
    { transferVersion: "old" }, { transferVersion: undefined },
  ]) assert.equal((await ask(f, user, { ...question, ...extra })).status, 403);
  assert.equal((await ask(f, user, { ...home, transferProvider: "gemini" })).status, 403);
  assert.equal((await ask(f, user, {
    ...question, task: "study", conversationId: "home", context: { scope: "study", problems: [] },
  })).status, 400);
  await f.db.prepare("UPDATE ai_transfer_consents SET version='old' WHERE user_id=?").bind(user.id).run();
  assert.deepEqual(await providers(f, user), []);
  assert.equal((await ask(f, user, question)).status, 403);
  assert.equal(calls, 0);
  for (const table of ["ai_provider_budget", "ai_requests", "ai_request_context"])
    assert.equal((await f.db.prepare(`SELECT count(*) n FROM ${table}`).first()).n, 0);
  assert.deepEqual(await (await consent(f, user, "gemini")).json(), { providers: ["gemini"] });
  assert.equal((await ask(f, user, question)).status, 200);
  assert.deepEqual(await (await withdraw(f, user, "gemini")).json(), { providers: [] });
  assert.equal((await ask(f, user, aiBody())).status, 403);
  assert.equal(calls, 1);
  assert.equal((await (await f.call("/ai/" + question.requestId, { user })).json()).status, "succeeded");
  assert.equal((await (await f.call("/session", { user })).json()).entitlements.used, 1);
  assert.deepEqual(await providers(f, other), ["gemini"]);
});

test("consent lookups and mutations are throttled separately from withdrawal and other accounts", async t => {
  const f = await fixture({}, { ratelimits: {
    RECORD_LIMITER: { namespace_id: "1652078107", simple: { limit: 1, period: 10 } },
  } });
  t.after(f.close);
  const user = await fresh(f);
  const get = (ip, account = user) => f.call("/ai-consent", { user: account, headers: { "CF-Connecting-IP": ip } });
  assert.equal((await get("192.0.2.1")).status, 200);
  assert.equal((await get("192.0.2.2")).status, 429);
  assert.equal((await get("192.0.2.3", await fresh(f))).status, 200);
  assert.equal((await consent(f, user, "gemini")).status, 200);
  assert.equal((await consent(f, user, "gemini")).status, 429);
  assert.equal((await withdraw(f, user, "gemini")).status, 200);
});

test("migration never grants consent to a pre-existing session or resets its used allowance", async t => {
  const f = await fixture();
  t.after(f.close);
  const user = await fresh(f);
  await f.db.prepare("DROP TABLE ai_transfer_consents").run();
  await f.db.prepare("INSERT INTO account_agreements VALUES(?,?,?,?)")
    .bind(user.id, AI_TRANSFER_VERSION, AI_TRANSFER_VERSION, timestamp()).run();
  await f.db.prepare("UPDATE credit_grants SET remaining=50 WHERE user_id=?").bind(user.id).run();
  const migration = await readFile(new URL("../migrations/0009_ai_transfer_consent.sql", import.meta.url), "utf8");
  await f.db.prepare(migration).run();
  assert.deepEqual(await providers(f, user), []);
  assert.equal((await ask(f, user, aiBody())).status, 403);
  assert.equal((await (await f.call("/session", { user })).json()).entitlements.total, 50);
});

test("withdrawal between request validation and reservation stops the atomic D1 admission", async t => {
  const f = await fixture();
  t.after(f.close);
  const user = await fresh(f);
  await consent(f, user, "gemini");
  const request = new Request(origin + "/api/ai", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(aiBody()),
  });
  const env = {
    ...f.bindings, DB: f.db,
    AI_GENERATION_LIMITER: { limit: async () => {
      assert.equal((await withdraw(f, user, "gemini")).status, 200);
      return { success: true };
    } },
  };
  await assert.rejects(generate(request, env, user.id), { status: 403 });
  assert.equal((await f.db.prepare("SELECT count(*) n FROM ai_requests").first()).n, 0);
  assert.equal((await f.db.prepare("SELECT count(*) n FROM ai_provider_budget").first()).n, 0);
});
