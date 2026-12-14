import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { fixture, tossProvider, timestamp, state, hash, origin } from "./helpers.mjs";
import { nextMonth } from "../billing.mjs";
let f, provider;
before(async () => {
  f = await fixture();
  provider = tossProvider(f);
});
after(async () => {
  await f?.close();
});
const rights = async (user) =>
  (await (await f.call("/session", { user })).json()).entitlements;
function signedHook(data, options = {}) {
  const event = { eventType: "PAYMENT_STATUS_CHANGED", data };
  const raw = JSON.stringify(event, null, 2) + "\n";
  const time = options.time ?? new Date().toISOString();
  const secret = options.billing ? f.bindings.TOSS_BILLING_WEBHOOK_KEY : f.bindings.TOSS_PAYMENT_WEBHOOK_KEY;
  const tag = createHmac("sha256", secret).update(raw + ":" + time).digest("base64");
  return f.mf.dispatchFetch(origin + "/api/billing/webhook", {
    method: "POST",
    headers: {
      "Content-Type": "application/json; charset=UTF-8",
      "tosspayments-webhook-transmission-time": time,
      "tosspayments-webhook-signature": options.signature ?? "v1:" + Buffer.alloc(32).toString("base64") + ", v1:" + tag,
    },
    body: options.changed ? JSON.stringify(event) : raw,
  });
}

async function order(user, product) {
  const r = await f.call("/billing/orders", {
    user,
    method: "POST",
    body: { product },
  });
  assert.equal(r.status, 200, await r.clone().text());
  return r.json();
}
async function buy(user) {
  const o = await order(user, "ad_free");
  const r = await f.call("/billing/confirm", {
    user,
    method: "POST",
    body: {
      orderId: o.orderId,
      amount: o.amount,
      paymentKey: "pay_" + o.orderId,
    },
  });
  assert.equal(r.status, 200, await r.clone().text());
  return o;
}
async function subscribe(user) {
  const o = await order(user, "subscription");
  const r = await f.call("/billing/authorize", {
    user,
    method: "POST",
    body: {
      orderId: o.orderId,
      customerKey: o.customerKey,
      authKey: "test-auth-key",
    },
  });
  assert.equal(r.status, 200, await r.clone().text());
  return o;
}
async function cron() {
  const worker = await f.mf.getWorker();
  await worker.scheduled({ cron: "*/15 * * * *", scheduledTime: Date.now() });
}

test("payment notifications require the correct merchant, exact bytes and fresh time before provider lookup", async () => {
  const user = await f.user(), o = await order(user, "ad_free");
  const data = { orderId: o.orderId, orderName: "학습 이용권" };
  const lookups = provider.counts.queries;
  const plain = await f.call("/billing/webhook", { method: "POST", body: { data } });
  assert.equal(plain.status, 401);
  for (const options of [
    { time: "invalid" }, { time: new Date(Date.now() - 310000).toISOString() },
    { time: new Date(Date.now() + 310000).toISOString() }, { changed: true },
    { signature: "v1:invalid" }, { billing: true },
  ]) assert.equal((await signedHook(data, options)).status, 401);
  assert.equal(provider.counts.queries, lookups);
  assert.equal((await f.db.prepare("SELECT COUNT(*) AS n FROM webhook_events WHERE order_id=?").bind(o.orderId).first()).n, 0);
  assert.equal((await rights(user)).permanent, 10);
});

test("one-time payment is 4900; concurrent confirmation and duplicate signed webhooks grant exactly 30", async () => {
  const user = await f.user(),
    o = await order(user, "ad_free");
  assert.equal(o.amount, 4900);
  assert.equal(
    (
      await f.call("/billing/confirm", {
        user,
        method: "POST",
        body: { orderId: o.orderId, amount: 1, paymentKey: "wrong" },
      })
    ).status,
    400,
  );
  const value = {
    orderId: o.orderId,
    amount: o.amount,
    paymentKey: "pay_" + o.orderId,
  };
  const results = await Promise.all(
    [1, 2, 3].map(() =>
      f.call("/billing/confirm", { user, method: "POST", body: value }),
    ),
  );
  assert.ok(results.every((x) => x.status === 200));
  assert.equal((await rights(user)).permanent, 40);
  assert.equal((await rights(user)).adFree, true);
  const event = {
    eventType: "PAYMENT_STATUS_CHANGED",
    data: { orderId: o.orderId, status: "CANCELED", paymentKey: "forged" },
  };
  const hooks = await Promise.all(
    [1, 2, 3].map(() =>
      signedHook(event.data),
    ),
  );
  assert.ok(hooks.every((x) => x.status === 200));
  assert.equal((await rights(user)).permanent, 40);
  assert.equal(
    (
      await f.db
        .prepare("SELECT COUNT(*) AS n FROM credit_grants WHERE order_id=?")
        .bind(o.orderId)
        .first()
    ).n,
    1,
  );
});
test("direct subscription costs 6900 and provides 200 monthly credits plus signup credits", async () => {
  const user = await f.user(),
    o = await subscribe(user);
  assert.equal(o.amount, 6900);
  const r = await rights(user);
  assert.equal(r.monthly, 200);
  assert.equal(r.permanent, 10);
  assert.equal(r.adFree, true);
  const record = await f.db
    .prepare("SELECT billing_cipher FROM subscriptions WHERE user_id=?")
    .bind(user.id)
    .first();
  assert.ok(!record.billing_cipher.includes("secret-billing-key"));
});
test("permanent ad-free buyer gets lifetime-first subscription for 4900; renewal is 6900 once", async () => {
  const user = await f.user();
  await buy(user);
  assert.equal((await rights(user)).firstMonthPrice, 4900);
  const o = await subscribe(user);
  assert.equal(o.amount, 4900);
  assert.equal((await rights(user)).firstMonthPrice, 6900);
  await f.db
    .prepare("UPDATE subscriptions SET period_end=? WHERE user_id=?")
    .bind(timestamp() - 5, user.id)
    .run();
  await f.db
    .prepare(
      "UPDATE credit_grants SET expires_at=? WHERE user_id=? AND kind='monthly'",
    )
    .bind(timestamp() - 5, user.id)
    .run();
  await Promise.all([cron(), cron()]);
  const renewals = (
    await f.db
      .prepare("SELECT * FROM orders WHERE user_id=? AND product='renewal'")
      .bind(user.id)
      .all()
  ).results;
  assert.equal(renewals.length, 1);
  assert.equal(renewals[0].status, "paid");
  assert.equal(renewals[0].amount, 6900);
  assert.equal((await rights(user)).monthly, 200);
  assert.equal((await rights(user)).permanent, 40);
});
test("cancel at period end preserves notes and permanent ads; resubscription never repeats discount", async () => {
  const user = await f.user();
  await buy(user);
  await subscribe(user);
  await f.call("/state", { user, method: "PUT", body: { revision: 0, state } });
  assert.equal(
    (await f.call("/billing/cancel", { user, method: "POST", body: {} }))
      .status,
    200,
  );
  assert.equal((await rights(user)).subscription.status, "cancelling");
  assert.equal((await rights(user)).monthly, 200);
  await f.db
    .prepare("UPDATE subscriptions SET period_end=? WHERE user_id=?")
    .bind(timestamp() - 2, user.id)
    .run();
  await f.db
    .prepare(
      "UPDATE credit_grants SET expires_at=? WHERE user_id=? AND kind='monthly'",
    )
    .bind(timestamp() - 2, user.id)
    .run();
  const before = provider.counts.approved;
  await cron();
  assert.equal(provider.counts.approved, before);
  assert.equal((await rights(user)).permanentAdFree, true);
  assert.deepEqual(
    (await (await f.call("/state", { user })).json()).state.notes,
    state.notes,
  );
  const o = await subscribe(user);
  assert.equal(o.amount, 6900);
});
test("full refunds revoke only that order benefits; duplicate refunds/webhooks cannot regrant", async () => {
  const user = await f.user(),
    purchase = await buy(user),
    subscription = await subscribe(user);
  await f.call("/billing/refund", {
    user,
    method: "POST",
    body: { orderId: subscription.orderId },
  });
  const r = await rights(user);
  assert.equal(r.monthly, 0);
  assert.equal(r.permanent, 40);
  assert.equal(r.adFree, true);
  assert.equal(r.firstMonthPrice, 6900);
  await f.call("/billing/refund", {
    user,
    method: "POST",
    body: { orderId: purchase.orderId },
  });
  await f.call("/billing/refund", {
    user,
    method: "POST",
    body: { orderId: purchase.orderId },
  });
  assert.equal((await signedHook({ orderId: purchase.orderId, status: "DONE" })).status, 200);
  assert.equal((await rights(user)).permanent, 10);
  assert.equal((await rights(user)).adFree, false);
  const stranger = await f.user();
  assert.equal(
    (
      await f.call("/billing/refund", {
        user: stranger,
        method: "POST",
        body: { orderId: purchase.orderId },
      })
    ).status,
    404,
  );
});
test("untrusted amount/currency cannot grant entitlements", async () => {
  const user = await f.user(),
    o = await order(user, "ad_free");
  provider.payments.set(o.orderId, {
    orderId: o.orderId,
    totalAmount: 1,
    currency: "KRW",
    paymentKey: "fake",
    status: "DONE",
  });
  assert.equal(
    (
      await signedHook({ orderId: o.orderId })
    ).status,
    409,
  );
  assert.equal((await rights(user)).total, 10);
});
test("monthly period uses calendar month boundaries including leap years", () => {
  assert.equal(
    new Date(
      nextMonth(Date.parse("2028-01-31T03:00:00Z") / 1000) * 1000,
    ).toISOString(),
    "2028-02-29T03:00:00.000Z",
  );
});
test("staging rejects live credentials before contacting Toss", async () => {
  const other = await fixture({ TOSS_PAYMENT_SECRET_KEY: "live_sk_forbidden" });
  try {
    const user = await other.user();
    assert.equal(
      (
        await other.call("/billing/orders", {
          user,
          method: "POST",
          body: { product: "ad_free" },
        })
      ).status,
      503,
    );
  } finally {
    await other.close();
  }
});

test("an abandoned direct quote is repriced after buying permanent ad removal", async () => {
  const user = await f.user();
  const original = await order(user, "subscription");
  assert.equal(original.amount, 6900);
  await buy(user);
  const updated = await order(user, "subscription");
  assert.equal(updated.orderId, original.orderId);
  assert.equal(updated.amount, 4900);
});
test("lost subscription approval is recovered by provider lookup without another charge", async () => {
  const user = await f.user(),
    o = await order(user, "subscription");
  provider.controls.dropNextApproval = true;
  const input = {
    orderId: o.orderId,
    customerKey: o.customerKey,
    authKey: "retry-test-auth",
  };
  const before = provider.counts.approved;
  assert.equal(
    (await f.call("/billing/authorize", { user, method: "POST", body: input }))
      .status,
    502,
  );
  assert.equal((await rights(user)).monthly, 0);
  assert.equal(
    (await f.call("/billing/authorize", { user, method: "POST", body: input }))
      .status,
    200,
  );
  assert.equal(provider.counts.approved, before + 1);
  assert.equal((await rights(user)).monthly, 200);
});
test("cancellation received before approval still consumes the lifetime first subscription discount", async () => {
  const user = await f.user();
  await buy(user);
  const o = await order(user, "subscription");
  provider.payments.set(o.orderId, {
    orderId: o.orderId,
    paymentKey: "pay_" + o.orderId,
    totalAmount: 4900,
    balanceAmount: 0,
    status: "CANCELED",
    currency: "KRW",
    approvedAt: new Date().toISOString(),
  });
  assert.equal(
    (
      await signedHook({ orderId: o.orderId }, { billing: true })
    ).status,
    200,
  );
  assert.equal((await rights(user)).monthly, 0);
  assert.equal((await rights(user)).firstMonthPrice, 6900);
});

test("late renewal purchases a fresh month instead of repeatedly charging expired cycles", async () => {
  const user = await f.user();
  await subscribe(user);
  await f.db
    .prepare("UPDATE subscriptions SET period_end=? WHERE user_id=?")
    .bind(timestamp() - 70 * 86400, user.id)
    .run();
  await f.db
    .prepare(
      "UPDATE credit_grants SET expires_at=1 WHERE user_id=? AND kind='monthly'",
    )
    .bind(user.id)
    .run();
  const before = provider.counts.approved;
  await cron();
  await cron();
  assert.equal(provider.counts.approved, before + 1);
  const current = await rights(user);
  assert.equal(current.monthly, 200);
  assert.ok(current.subscription.period_end > timestamp() + 27 * 86400);
});

test("an expired provider renewal order is never approved again", async () => {
  const user = await f.user();
  await subscribe(user);
  const end = timestamp() - 5;
  await f.db
    .prepare("UPDATE subscriptions SET period_end=? WHERE user_id=?")
    .bind(end, user.id)
    .run();
  const id = "renew_" + hash(user.id + ":" + end).slice(0, 48);
  provider.payments.set(id, {
    orderId: id,
    paymentKey: "pay_" + id,
    totalAmount: 6900,
    balanceAmount: 6900,
    status: "EXPIRED",
    currency: "KRW",
  });
  const before = provider.counts.approved;
  await cron();
  await cron();
  assert.equal(provider.counts.approved, before);
  assert.equal((await rights(user)).subscription.status, "ended");
});
