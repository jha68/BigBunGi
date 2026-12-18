import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import { DAILY_CALLS, reserveProviderCalls, restoreUsage } from "../beta-quota.mjs";
import { AI_ACCOUNT_LIMIT, AI_WINDOW_LIMIT, AI_WINDOW_SECONDS } from "../../shared/ai-limits.mjs";
import { aiBody, fixture, gemini, turn } from "./helpers.mjs";

const ask = (f, user, body = aiBody()) => f.call("/ai", { method: "POST", user, body });
const rights = async (f, user) => (await (await f.call("/session", { user })).json()).entitlements;
const note = () => ({ ...aiBody(), task: "notes", history: [turn] });

test("D1 enforces a rolling account window across features and atomically admits just the tenth concurrent request", async t => {
  const f = await fixture({ HOME_AI_ENABLED: "true", OPENAI_API_KEY: "mock-home" });
  t.after(f.close);
  const user = await f.user(), other = await f.user(), first = aiBody();
  const home = { ...aiBody(), transferProvider: "openai", conversationId: "home", task: "study-filtered",
    context: { documents: [{ id: "t1-01", title: "복습", source: "notes", text: "질문" }] } };
  f.mock.get("https://api.openai.com").intercept({ path: "/v1/responses", method: "POST" })
    .reply(200, { status: "completed", output: [{ type: "message", content: [{ type: "output_text", text: "ok" }] }] });
  gemini(f).persist();
  for (const input of [first, note(), home, ...Array.from({length: 6}, () => aiBody())])
    assert.equal((await ask(f, user, input)).status, 200);
  const responses = await Promise.all([ask(f, user), ask(f, user, note())]);
  assert.deepEqual(responses.map(r => r.status).sort(), [200, 429]);
  const blocked = await ask(f, user, { ...home, requestId: crypto.randomUUID() });
  assert.equal(blocked.status, 429);
  const retry = Number(blocked.headers.get("Retry-After"));
  assert.ok(retry > 0 && retry <= AI_WINDOW_SECONDS);
  assert.equal((await blocked.json()).retryAfter, retry);
  assert.deepEqual(await rights(f, user), { total: 90, used: 10, limit: 100 });
  assert.equal((await (await ask(f, user, first)).json()).replayed, true);
  assert.equal((await ask(f, other)).status, 200);
  assert.equal((await f.db.prepare("SELECT COUNT(*) AS n FROM ai_requests WHERE user_id=?").bind(user.id).first()).n, AI_WINDOW_LIMIT);

  // Crossing a ten-minute wall-clock boundary cannot reset the whole window.
  await f.db.prepare("UPDATE ai_requests SET created_at=unixepoch()-? WHERE user_id=? AND id=?")
    .bind(AI_WINDOW_SECONDS, user.id, first.requestId).run();
  assert.equal((await ask(f, user)).status, 200);
  assert.equal((await ask(f, user)).status, 429);
  assert.equal((await rights(f, user)).total, 89);
});

test("failed, cancelled and expired attempts count for 600 seconds, without spending successful uses", async t => {
  const f = await fixture();
  t.after(f.close);
  const user = await f.user();
  for (let i = 0; i < 9; i++)
    await f.db.prepare(`INSERT INTO ai_requests VALUES (?,?,?,?,?,NULL,unixepoch()-450,unixepoch()-330)`)
      .bind(user.id, crypto.randomUUID(), "old", ["failed","cancelled","pending"][i%3], "signup:"+user.id).run();
  gemini(f, { status: 500 });
  assert.equal((await ask(f, user)).status, 502);
  const limited = await ask(f, user);
  assert.equal(limited.status, 429);
  assert.ok(+limited.headers.get("Retry-After") <= 150);
  assert.equal((await rights(f, user)).total, AI_ACCOUNT_LIMIT);
  assert.equal((await f.db.prepare("SELECT calls FROM ai_provider_budget").first()).calls, 1);
});

test("deletion never carries forward a 31-day-old request or inherited cooldown, even before cleanup", async t => {
  const f = await fixture();
  t.after(f.close);
  const user = await f.user(), env = { ...f.bindings, DB: f.db };
  const remove = async account => {
    const response = await f.call("/account", {
      user: account, method: "DELETE", body: { confirmation: account.id + "@example.com" },
    });
    assert.equal(response.status, 200);
    return f.db.prepare("SELECT used,last_request FROM ai_beta_deletions").first();
  };
  const rejoin = async () => {
    const next = await f.user(user.sub);
    await f.db.batch(await restoreUsage(env, user.sub));
    return next;
  };
  gemini(f).persist();
  assert.equal((await ask(f, user)).status, 200);
  assert.ok((await remove(user)).last_request > 0);
  const next = await rejoin();
  assert.equal((await ask(f, next)).status, 429);
  // Simulate a user who rejoined immediately, then returned a month later.
  // Older deployments left this expired cooldown attached to the new account.
  await f.db.prepare("UPDATE ai_rejoin_cooldowns SET last_request=unixepoch()-31*86400 WHERE user_id=?")
    .bind(next.id).run();
  assert.deepEqual(await remove(next), { used: 1, last_request: 0 });
  const again = await rejoin();
  assert.equal((await rights(f, again)).total, 99);
  assert.equal((await ask(f, again)).status, 200);
  await f.db.prepare("UPDATE ai_requests SET created_at=unixepoch()-31*86400 WHERE user_id=?").bind(again.id).run();
  assert.deepEqual(await remove(again), { used: 2, last_request: 0 });
  // More than 30 days since deletion, even if the scheduled purge was delayed.
  await f.db.prepare("UPDATE ai_beta_deletions SET expires_at=expires_at-31*86400").run();
  assert.equal((await rights(f, await rejoin())).total, AI_ACCOUNT_LIMIT);
  assert.equal(await f.db.prepare("SELECT subject_key FROM ai_beta_deletions").first(), null);
});

test("100 successful generations across ten windows exhaust the account even after deletion and retries", async t => {
  // Advance D1 timestamps between windows. Leave only the supplementary
  // location-based throttles elevated for this accelerated test.
  const f = await fixture({}, { ratelimits: {
    AI_GENERATION_LIMITER: { namespace_id: "1652078105", simple: { limit: 200, period: 60 } },
    RECORD_LIMITER: { namespace_id: "1652078107", simple: { limit: 200, period: 10 } },
  } });
  t.after(f.close);
  const user = await f.user(), input = note();
  await f.db.prepare("INSERT INTO credit_grants VALUES('paid',?,'purchase',30,30,NULL,NULL)").bind(user.id).run();
  gemini(f).persist();
  for (let i = 0; i < 100; i++) {
    if (i && i % 10 === 0)
      await f.db.prepare("UPDATE ai_requests SET created_at=created_at-600 WHERE user_id=?").bind(user.id).run();
    assert.equal((await ask(f, user, i === 99 ? input : aiBody())).status, 200, 'attempt ' + (i+1));
  }
  assert.equal((await (await ask(f, user, input)).json()).replayed, true);
  assert.deepEqual(await rights(f, user), { total: 0, used: 100, limit: 100 });
  assert.equal((await f.call("/conversations/t1-01", { method: "DELETE", user, body: { revision: 0, epoch: 0 } })).status, 200);
  const stopped = await ask(f, user, { ...aiBody(), epoch: 1 });
  assert.equal(stopped.status, 403);
  assert.match((await stopped.json()).error, /100회/);
  assert.equal((await f.db.prepare("SELECT calls FROM ai_provider_budget").first()).calls, 100);
});

test("the service-wide budget is atomic across accounts and resets at UTC midnight without rolling back", async t => {
  const f = await fixture();
  t.after(f.close);
  const env = { DB: f.db }, a = await f.user(), b = await f.user();
  const reserve = n => reserveProviderCalls(env, "practice", n);
  assert.equal(await reserve(DAILY_CALLS.practice - 1), true);
  assert.equal(await reserve(2), false);
  gemini(f).persist();
  const responses = await Promise.all([ask(f, a), ask(f, b)]);
  assert.deepEqual(responses.map(r => r.status).sort(), [200,503]);
  assert.equal((await rights(f, a)).total + (await rights(f, b)).total, 199);
  assert.equal(await reserveProviderCalls(env, "home", 3), true);
  await f.db.prepare("UPDATE ai_provider_budget SET day=day-1 WHERE provider='practice'").run();
  assert.equal(await reserve(1), true);
  assert.equal((await f.db.prepare("SELECT calls FROM ai_provider_budget WHERE provider='practice'").first()).calls, 1);
});

test("0007 upgrades existing ten-use grants, preserving past usage and learning data", async t => {
  const f = await fixture();
  t.after(f.close);
  // Recreate the pre-0007 schema in this disposable D1 instance.
  for (const sql of [
    "DROP TRIGGER beta_ai_window", "DROP INDEX ai_requests_by_time", "DROP INDEX ai_live_responses",
    "DROP INDEX ai_cancellation_time", "DROP INDEX sessions_by_account", "DROP TABLE ai_beta_deletions",
    "DROP TABLE ai_rejoin_cooldowns", "DROP TABLE ai_provider_budget",
  ]) await f.db.prepare(sql).run();
  const a = await f.user(), b = await f.user();
  await f.db.prepare("UPDATE credit_grants SET amount=10, remaining=CASE WHEN user_id=? THEN 3 ELSE 10 END").bind(a.id).run();
  await f.db.prepare("INSERT INTO records VALUES(?, 'study', 4, 'private', unixepoch())").bind(a.id).run();
  await f.db.prepare("INSERT INTO ai_requests VALUES(?,?,'old','succeeded',NULL,NULL,unixepoch()-700,0)").bind(b.id, crypto.randomUUID()).run();
  const sql = (await readFile(new URL("../migrations/0007_beta_quota.sql", import.meta.url), "utf8")).replace(/^\s*--.*$/gm, "");
  for (const statement of sql.match(/CREATE TRIGGER[\s\S]*?\nEND;|[^\s][^;]*;/g))
    await f.db.prepare(statement).run();
  assert.deepEqual(await rights(f, a), { total: 93, used: 7, limit: 100 });
  assert.equal((await rights(f, b)).total, 99);
  assert.equal((await rights(f, await f.user())).total, AI_ACCOUNT_LIMIT);
  assert.equal((await f.db.prepare("SELECT data FROM records WHERE user_id=?").bind(a.id).first()).data, "private");
});
