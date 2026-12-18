import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import { AI_GENERATION_RATE, MAX_PENDING } from "../ai-policy.mjs";
import { deploymentConfig } from "../deploy.mjs";
import { validConversationId } from "../record-validation.mjs";
import { aiBody, fixture, gemini, timestamp } from "./helpers.mjs";

const ask = (f, user, body, headers) => f.call("/ai", { method: "POST", user, body, headers });
const cancel = (f, user, id) => f.call(`/ai/${id}/cancel`, { method: "POST", user, body: {} });
const balance = async (f, user) => (await (await f.call("/session", { user })).json()).entitlements.total;

test("staging and production configure separate generation limits with matching local bindings", async () => {
  const config = JSON.parse(await readFile(new URL("../wrangler.jsonc", import.meta.url)));
  const ids = new Set();
  for (const stage of ["staging", "production"]) {
    const deployed = deploymentConfig(stage, {
      SAAS_RELEASE_APPROVED: "true", CLOUDFLARE_ACCOUNT_ID: "test", CLOUDFLARE_API_TOKEN: "test",
      SAAS_D1_ID: "11111111-1111-1111-1111-111111111111",
      SAAS_APP_ORIGIN: stage === "production" ? "https://bigbungi.com" : "https://example.workers.dev",
    });
    assert.deepEqual(deployed.ratelimits, config.env[stage].ratelimits);
    assert.deepEqual(deployed.ratelimits.find(x => x.name === "AI_GENERATION_LIMITER").simple, AI_GENERATION_RATE);
    for (const { namespace_id } of deployed.ratelimits) {
      assert.ok(!ids.has(namespace_id));
      ids.add(namespace_id);
    }
  }
});

test("conversation IDs match 50 practice and 98 mock questions plus the home tutor", () => {
  assert.ok(validConversationId("home"));
  for (const prefix of ["t1", "t2", "t3", ...Array.from({ length: 11 }, (_, i) => "r" + String(i+2).padStart(2,"0"))]) {
    const max = prefix === "t1" ? 30 : prefix.startsWith("t") ? 10 : Number(prefix.slice(1)) <= 5 ? 14 : 6;
    for (let i = 0; i <= max + 1; i++)
      assert.equal(validConversationId(prefix + "-" + String(i).padStart(2,"0")), i >= 1 && i <= max);
  }
  for (const invalid of [null, ["home"], "r01-01", "r13-01", "t4-01"])
    assert.equal(validConversationId(invalid), false);
});

test("invalid task, problem and history combinations never create an AI reservation", async t => {
  const f = await fixture();
  t.after(f.close);
  const user = await f.user();
  const base = aiBody();
  for (const invalid of [
    null, [], { ...base, requestId: [base.requestId] }, { ...base, conversationId: "t1-02" },
    { ...base, task: "study" }, { ...base, task: "notes", conversationId: "home" },
    { ...base, context: { ...base.context, examReview: {} } },
    { ...base, context: { ...base.context, currentCode: "x".repeat(60001) } },
    { ...base, history: [{ question: {}, answer: "old" }] },
  ]) assert.equal((await ask(f, user, invalid)).status, 400);
  assert.equal((await ask(f, user, base, { "Content-Type": "application/json-seq" })).status, 415);
  assert.equal((await f.call("/conversations/t1-31", { user, method: "PUT", body: { revision: 0, turns: [] } })).status, 404);
  assert.equal((await f.db.prepare("SELECT COUNT(*) AS n FROM ai_requests").first()).n, 0);
  assert.equal(await balance(f, user), 100);
  gemini(f);
  assert.equal((await ask(f, user, base, { "Content-Type": "application/json; charset=utf-8" })).status, 200);
});

test("generation limits isolate accounts, preserve free replays and allow existing requests to stop", async t => {
  const f = await fixture({}, {
    ratelimits: { AI_GENERATION_LIMITER: { namespace_id: "1652078105", simple: { limit: 1, period: 60 } } },
  });
  t.after(f.close);
  const a = await f.user(), b = await f.user(), original = aiBody();
  gemini(f).persist();
  assert.equal((await ask(f, a, original)).status, 200);
  const limited = await ask(f, a, aiBody());
  assert.equal(limited.status, 429);
  assert.equal(limited.headers.get("Retry-After"), "60");
  assert.equal((await (await ask(f, a, original)).json()).replayed, true);
  assert.equal(await balance(f, a), 99);
  assert.equal((await ask(f, b, aiBody())).status, 200);
  assert.equal((await cancel(f, a, "early-cancel-1")).status, 200);
  assert.equal((await cancel(f, a, "early-cancel-2")).status, 429);
  assert.equal((await (await cancel(f, a, "early-cancel-1")).json()).status, "cancelled");
  assert.equal((await (await cancel(f, a, original.requestId)).json()).status, "succeeded");
  assert.equal((await f.db.prepare("SELECT COUNT(*) AS n FROM ai_cancellations").first()).n, 1);
  assert.equal((await f.db.prepare("SELECT COUNT(*) AS n FROM ai_requests").first()).n, 2);
});

test("active reservations are capped across grants and cancellation releases capacity immediately", async t => {
  const f = await fixture();
  t.after(f.close);
  const user = await f.user(), now = timestamp();
  await f.db.prepare("INSERT INTO credit_grants VALUES(?,?,'monthly',1,1,?,NULL)")
    .bind("month", user.id, now + 3600).run();
  for (let i = 0; i < MAX_PENDING; i++) {
    await f.db.prepare("INSERT INTO ai_requests VALUES(?,?,?,'pending',?,NULL,?,?)")
      .bind(user.id, "pending-" + i, "fixture", i ? "signup:" + user.id : "month", now, now + 90).run();
  }
  const input = aiBody();
  const limited = await ask(f, user, input);
  assert.equal(limited.status, 429);
  assert.equal(limited.headers.get("Retry-After"), "5");
  assert.equal((await (await f.call("/ai/" + input.requestId, { user })).json()).status, "new");
  assert.equal((await (await cancel(f, user, "pending-0")).json()).status, "cancelled");
  gemini(f);
  assert.equal((await ask(f, user, input)).status, 200);
  assert.equal(await balance(f, user), 100 - MAX_PENDING);
});
