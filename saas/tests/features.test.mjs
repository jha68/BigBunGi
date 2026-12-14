import { test } from "node:test";
import assert from "node:assert/strict";
import { fixture, aiBody, state, turn, timestamp, gemini } from "./helpers.mjs";

for (const retainedKeys of [false, true]) {
  test(`disabled services preserve learning and credits without provider calls (retained keys: ${retainedKeys})`, async (t) => {
    const f = await fixture({
      AI_ENABLED: "false", PAYMENTS_ENABLED: "false",
      ...(retainedKeys ? {} : {
        GEMINI_API_KEY: "", TOSS_PAYMENT_CLIENT_KEY: "", TOSS_PAYMENT_SECRET_KEY: "",
        TOSS_BILLING_CLIENT_KEY: "", TOSS_BILLING_SECRET_KEY: "", TOSS_PAYMENT_WEBHOOK_KEY: "", TOSS_BILLING_WEBHOOK_KEY: "", BILLING_ENCRYPTION_KEY: "",
      }),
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
      assert.equal((await f.call("/billing/orders", { user: a, method: "POST", body: { product } })).status, 503);
    for (const path of ["confirm", "authorize", "refund", "reconcile", "webhook"])
      assert.equal((await f.call("/billing/" + path, { user: a, method: "POST", body: {} })).status, 503);
    const ended = timestamp() - 60;
    await f.db.prepare("INSERT INTO subscriptions(user_id,customer_key,billing_cipher,status,period_end) VALUES(?,?,?,'active',?)")
      .bind(a.id, "customer_" + a.id, "retained-cipher", ended).run();
    // A retained active subscription must not create orders or charge via Cron.
    const worker = await f.mf.getWorker();
    await worker.scheduled({ cron: "*/15 * * * *", scheduledTime: Date.now() });
    assert.equal((await f.db.prepare("SELECT period_end FROM subscriptions WHERE user_id=?").bind(a.id).first()).period_end, ended);
    assert.deepEqual((await (await f.call("/billing/orders", { user: a })).json()).orders, []);
    assert.equal((await f.call("/billing/cancel", { user: a, method: "POST", body: {} })).status, 200);
    assert.equal((await f.db.prepare("SELECT status FROM subscriptions WHERE user_id=?").bind(a.id).first()).status, "cancelling");
    assert.equal((await f.db.prepare("SELECT COUNT(*) AS n FROM ai_requests").first()).n, 0);
    assert.equal((await (await f.call("/session", { user: a })).json()).entitlements.total, 10);
    assert.equal(calls, 0);
    assert.equal((await f.call("/logout", { user: a, method: "POST", body: {} })).status, 200);
    assert.equal((await f.call("/state", { user: a })).status, 401);
  });
}

test("each service can be enabled independently and missing credentials fail closed", async (t) => {
  const ai = await fixture({ PAYMENTS_ENABLED: "false" });
  t.after(() => ai.close());
  assert.deepEqual((await (await ai.call("/session")).json()).features, { ai: true, payments: false });
  const user = await ai.user();
  gemini(ai);
  assert.equal((await ai.call("/ai", { user, method: "POST", body: aiBody() })).status, 200);
  assert.equal((await (await ai.call("/session", { user })).json()).entitlements.total, 9);

  const payments = await fixture({ AI_ENABLED: "false" });
  t.after(() => payments.close());
  assert.deepEqual((await (await payments.call("/session")).json()).features, { ai: false, payments: true });
  assert.equal((await payments.call("/billing/orders", { user: await payments.user(), method: "POST", body: { product: "ad_free" } })).status, 200);

  const incomplete = await fixture({ GEMINI_API_KEY: "", TOSS_BILLING_SECRET_KEY: "" });
  t.after(() => incomplete.close());
  assert.deepEqual((await (await incomplete.call("/session")).json()).features, { ai: false, payments: false });
  const noSignature = await fixture({ TOSS_PAYMENT_WEBHOOK_KEY: "" });
  t.after(noSignature.close);
  assert.equal((await (await noSignature.call("/health")).json()).features.payments, false);
  assert.equal((await noSignature.call("/billing/webhook", { method: "POST", body: {} })).status, 503);
  const basic = await fixture({ AI_ENABLED: "", PAYMENTS_ENABLED: "" });
  t.after(() => basic.close());
  assert.deepEqual((await (await basic.call("/session")).json()).features, { ai: false, payments: false });
});
