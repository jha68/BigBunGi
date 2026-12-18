import { test } from "node:test";
import assert from "node:assert/strict";
import { fixture, aiBody, state, turn, timestamp, gemini } from "./helpers.mjs";
import { AI_ACCOUNT_LIMIT, AI_WINDOW_SECONDS } from "../../shared/ai-limits.mjs";
import { AI_RECOVERY_SECONDS } from "../../shared/ai-recovery.mjs";

for (const retainedKeys of [false, true]) {
  test(`disabled services preserve learning and credits without provider calls (retained keys: ${retainedKeys})`, async (t) => {
    const f = await fixture({
      AI_ENABLED: "false",
      ...(retainedKeys ? {
        ENVIRONMENT: "production",
        PAYMENTS_ENABLED: "true", LIVE_PAYMENTS_ENABLED: "true", PAYMENTS_MODE: "live",
        TOSS_PAYMENT_CLIENT_KEY: "live_ck_fixture", TOSS_PAYMENT_SECRET_KEY: "live_sk_fixture",
        TOSS_BILLING_CLIENT_KEY: "live_ck_fixture", TOSS_BILLING_SECRET_KEY: "live_sk_fixture",
        TOSS_PAYMENT_WEBHOOK_KEY: "b".repeat(64), TOSS_BILLING_WEBHOOK_KEY: "c".repeat(64),
        BILLING_ENCRYPTION_KEY: "a".repeat(64),
      } : { GEMINI_API_KEY: "" }),
    });
    t.after(() => f.close());
    let calls = 0;
    for (const host of ["https://api.tosspayments.com", "https://generativelanguage.googleapis.com"])
      for (const method of ["GET", "POST"])
        f.mock.get(host).intercept({ path: /.*/, method }).reply(500, () => {
          calls++;
          return "unexpected provider request";
        }).persist();
    const a = await f.user(), b = await f.user();
    const health = await (await f.call("/health")).json();
    assert.deepEqual(health.features, { ai: false, payments: false });
    assert.equal(health.edition, "beta");
    assert.equal(health.payments, "disabled");
    assert.deepEqual((await (await f.call("/session")).json()).features, health.features);
    assert.equal((await f.call("/auth/google", { redirect: "manual" })).status, 302);
    assert.equal((await f.call("/state", { user: a, method: "PUT", body: { revision: 0, state } })).status, 200);
    assert.equal((await f.call("/conversations/t1-01", { user: a, method: "PUT", body: { revision: 0, turns: [turn] } })).status, 200);
    assert.deepEqual((await (await f.call("/state", { user: a })).json()).state, state);
    assert.equal((await (await f.call("/state", { user: b })).json()).state, null);
    assert.deepEqual((await (await f.call("/conversations/t1-01", { user: b })).json()).turns, []);
    for (const task of ["chat", "study", "notes"]) {
      const response = await f.call("/ai", { user: a, method: "POST", body: { ...aiBody(), task } });
      assert.equal(response.status, 503);
      assert.match((await response.json()).error, /준비 중/);
    }
    for (const product of ["ad_free", "subscription"])
      assert.equal((await f.call("/billing/orders", { user: a, method: "POST", body: { product } })).status, 404);
    for (const path of ["confirm", "authorize", "refund", "reconcile", "cancel", "webhook"])
      assert.equal((await f.call("/billing/" + path, { user: a, method: "POST", body: {} })).status, 404);
    assert.equal((await f.call("/billing/webhook", { method: "POST", body: {} })).status, 404);
    assert.equal((await f.call("/billing/orders")).status, 404);
    assert.equal((await f.call("/billing/orders", { user: a })).status, 404);
    const ended = timestamp() - 60;
    await f.db.prepare("INSERT INTO subscriptions(user_id,customer_key,billing_cipher,status,period_end) VALUES(?,?,?,'active',?)")
      .bind(a.id, "customer_" + a.id, "retained-cipher", ended).run();
    // A retained active subscription must not create orders or charge via Cron.
    const worker = await f.mf.getWorker();
    await worker.scheduled({ cron: "*/15 * * * *", scheduledTime: Date.now() });
    assert.equal((await f.db.prepare("SELECT period_end FROM subscriptions WHERE user_id=?").bind(a.id).first()).period_end, ended);
    assert.equal((await f.db.prepare("SELECT status FROM subscriptions WHERE user_id=?").bind(a.id).first()).status, "active");
    assert.equal((await f.db.prepare("SELECT COUNT(*) AS n FROM orders").first()).n, 0);
    assert.equal((await f.db.prepare("SELECT COUNT(*) AS n FROM ai_requests").first()).n, 0);
    assert.equal((await (await f.call("/session", { user: a })).json()).entitlements.total, AI_ACCOUNT_LIMIT);
    assert.equal(calls, 0);
    assert.equal((await f.call("/logout", { user: a, method: "POST", body: {} })).status, 200);
    assert.equal((await f.call("/state", { user: a })).status, 401);
  });
}

test("AI activation needs a configured provider and never enables purchases", async (t) => {
  const ai = await fixture();
  t.after(() => ai.close());
  assert.deepEqual((await (await ai.call("/session")).json()).features, { ai: true, payments: false });
  const user = await ai.user();
  gemini(ai);
  assert.equal((await ai.call("/ai", { user, method: "POST", body: aiBody() })).status, 200);
  assert.equal((await (await ai.call("/session", { user })).json()).entitlements.total, AI_ACCOUNT_LIMIT - 1);

  const incomplete = await fixture({ GEMINI_API_KEY: "" });
  t.after(() => incomplete.close());
  assert.deepEqual((await (await incomplete.call("/session")).json()).features, { ai: false, payments: false });
  const basic = await fixture({ AI_ENABLED: "" });
  t.after(() => basic.close());
  assert.deepEqual((await (await basic.call("/session")).json()).features, { ai: false, payments: false });
});

test("scheduled cleanup expires only old cancellation markers and deleted-account quotas", async t => {
  const f = await fixture();
  t.after(f.close);
  const user = await f.user(), now = timestamp();
  for (const [id, age, expiry] of [["old", AI_RECOVERY_SECONDS + 60, now - 60], ["fresh", 1, now + 3600]]) {
    await f.db.prepare("INSERT INTO ai_cancellations(user_id,id,created_at) VALUES(?,?,?)")
      .bind(user.id, id, now - age).run();
    await f.db.prepare("INSERT INTO ai_beta_deletions(subject_key,used,last_request,expires_at) VALUES(?,1,?,?)")
      .bind(id, now - age, expiry).run();
  }
  const worker = await f.mf.getWorker();
  await worker.scheduled({ cron: "*/15 * * * *", scheduledTime: Date.now() });
  assert.deepEqual((await f.db.prepare("SELECT id FROM ai_cancellations").all()).results, [{ id: "fresh" }]);
  assert.deepEqual((await f.db.prepare("SELECT subject_key FROM ai_beta_deletions").all()).results, [{ subject_key: "fresh" }]);
});

test("cleanup discards stale rejoin timestamps and unneeded digests while preserving spent uses", async t => {
  const f = await fixture();
  t.after(f.close);
  const active = await f.user(), legacy = await f.user(), now = timestamp();
  const recent = now - 60, stale = now - AI_WINDOW_SECONDS, historical = now - 31 * 86400;
  const expiry = now + 29 * 86400;
  await f.db.batch([
    f.db.prepare("INSERT INTO ai_rejoin_cooldowns VALUES(?,?),(?,?)").bind(active.id, recent, legacy.id, historical),
    ...[["failed-only", 0, stale], ["legacy", 3, historical], ["recent", 0, recent], ["used", 4, stale]]
      .map(([key, used, last]) => f.db.prepare("INSERT INTO ai_beta_deletions VALUES(?,?,?,?)")
        .bind(key, used, last, expiry)),
  ]);
  await (await f.mf.getWorker()).scheduled({ cron: "*/15 * * * *" });
  assert.deepEqual((await f.db.prepare("SELECT * FROM ai_rejoin_cooldowns").all()).results,
    [{ user_id: active.id, last_request: recent }]);
  assert.deepEqual((await f.db.prepare("SELECT * FROM ai_beta_deletions ORDER BY subject_key").all()).results, [
    { subject_key: "legacy", used: 3, last_request: 0, expires_at: expiry },
    { subject_key: "recent", used: 0, last_request: recent, expires_at: expiry },
    { subject_key: "used", used: 4, last_request: 0, expires_at: expiry },
  ]);
});
