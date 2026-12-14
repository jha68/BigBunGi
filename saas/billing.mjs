import { now, uuid, sha256, stmt, fail, json, body, PublicError } from "./common.mjs";
import { entitlements } from "./credits.mjs";
import { encryptBillingKey, decryptBillingKey } from "./billing-vault.mjs";
import { verifiedWebhook } from "./toss-webhook.mjs";
import { paymentsEnabled } from "./features.mjs";

export function nextMonth(seconds) {
  const date = new Date(seconds * 1000),
    day = date.getUTCDate();
  date.setUTCDate(1);
  date.setUTCMonth(date.getUTCMonth() + 1);
  const lastDay = new Date(
    Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0),
  ).getUTCDate();
  date.setUTCDate(Math.min(day, lastDay));
  return Math.floor(date.getTime() / 1000);
}
function keys(env, billing) {
  const secret =
    env[billing ? "TOSS_BILLING_SECRET_KEY" : "TOSS_PAYMENT_SECRET_KEY"];
  const client =
    env[billing ? "TOSS_BILLING_CLIENT_KEY" : "TOSS_PAYMENT_CLIENT_KEY"];
  const prefix =
    env.PAYMENTS_MODE === "live" &&
    env.ENVIRONMENT === "production" &&
    env.LIVE_PAYMENTS_ENABLED === "true"
      ? "live_"
      : "test_";
  if (
    !secret?.startsWith(prefix + "sk_") ||
    !client?.startsWith(prefix + "ck_")
  )
    fail(503, "결제 환경 설정을 준비 중입니다.");
  if (billing && !/^[a-f0-9]{64}$/.test(env.BILLING_ENCRYPTION_KEY || ""))
    fail(503, "구독 보관 키 설정을 확인해 주세요.");
  return { secret, client };
}
async function toss(env, billing, path, value, idempotency) {
  const { secret } = keys(env, billing);
  let response;
  try {
    response = await fetch("https://api.tosspayments.com" + path, {
      method: value === undefined ? "GET" : "POST",
      headers: {
        Authorization: "Basic " + btoa(secret + ":"),
        "Content-Type": "application/json",
        ...(idempotency ? { "Idempotency-Key": idempotency } : {}),
      },
      body: value === undefined ? undefined : JSON.stringify(value),
      signal: AbortSignal.timeout(20000),
    });
  } catch {
    fail(502, "결제 결과를 확인 중입니다. 같은 주문으로 다시 확인해 주세요.");
  }
  let data;
  try {
    data = await response.json();
  } catch {
    fail(502, "결제 결과를 확인하지 못했습니다.");
  }
  if (!response.ok)
    throw Object.assign(
      new PublicError(502, "결제사에서 요청을 완료하지 못했습니다. 같은 주문으로 다시 확인해 주세요."),
      { providerStatus: response.status, providerCode: data.code },
    );
  return data;
}
async function ownOrder(env, userId, id) {
  const order = await stmt(
    env,
    "SELECT * FROM orders WHERE id=? AND user_id=?",
    String(id || ""),
    userId,
  ).first();
  if (!order) fail(404, "주문을 찾을 수 없습니다.");
  return order;
}
export async function reconcile(env, order, payment) {
  if (
    payment.orderId !== order.id ||
    payment.totalAmount !== order.amount ||
    payment.currency !== "KRW" ||
    typeof payment.paymentKey !== "string" ||
    (order.payment_key && payment.paymentKey !== order.payment_key)
  )
    fail(409, "결제 정보가 주문과 일치하지 않습니다.");
  if (payment.status === "DONE") {
    if (payment.balanceAmount !== order.amount)
      fail(409, "결제 잔액이 일치하지 않습니다.");
    const approvedAt = Math.floor(Date.parse(payment.approvedAt) / 1000);
    if (!Number.isFinite(approvedAt))
      fail(409, "결제 승인 시간을 확인하지 못했습니다.");
    // A delayed successful renewal buys a fresh month; never bill expired catch-up cycles.
    const start = approvedAt;
    await stmt(
      env,
      "UPDATE orders SET status='paid',payment_key=?,paid_at=?,period_start=?,period_end=? WHERE id=? AND status='pending'",
      payment.paymentKey,
      approvedAt,
      order.product === "ad_free" ? null : start,
      order.product === "ad_free" ? null : nextMonth(start),
      order.id,
    ).run();
  } else if (payment.status === "CANCELED" && payment.balanceAmount === 0) {
    // Also reconcile cancellations that arrived before the approval notification.
    await env.DB.batch([
      stmt(
        env,
        "UPDATE orders SET status='failed',payment_key=? WHERE id=? AND status='pending'",
        payment.paymentKey,
        order.id,
      ),
      stmt(
        env,
        "UPDATE orders SET status='refunded',refunded_at=? WHERE id=? AND status='paid'",
        now(),
        order.id,
      ),
      stmt(
        env,
        "UPDATE users SET first_subscribed_at=COALESCE(first_subscribed_at,?) WHERE id=? AND ?!='ad_free' AND ? IS NOT NULL",
        Number.isFinite(Date.parse(payment.approvedAt))
          ? Math.floor(Date.parse(payment.approvedAt) / 1000)
          : null,
        order.user_id,
        order.product,
        Number.isFinite(Date.parse(payment.approvedAt))
          ? payment.approvedAt
          : null,
      ),
    ]);
  } else if (["ABORTED", "EXPIRED"].includes(payment.status)) {
    await stmt(
      env,
      "UPDATE orders SET status='failed',payment_key=? WHERE id=? AND status='pending'",
      payment.paymentKey,
      order.id,
    ).run();
  } else if (payment.status === "PARTIAL_CANCELED") {
    fail(409, "부분 환불은 운영자 정산 확인이 필요합니다.");
  }
  return stmt(
    env,
    "SELECT id,product,amount,status FROM orders WHERE id=?",
    order.id,
  ).first();
}
async function retrieve(env, order) {
  return toss(
    env,
    order.product !== "ad_free",
    "/v1/payments/orders/" + encodeURIComponent(order.id),
  );
}
async function charge(env, order, subscription) {
  if (order.status !== "pending") return order;
  // Always look up an ambiguous previous attempt before resending its stable order ID.
  try {
    const previous = await retrieve(env, order);
    if (["DONE", "CANCELED", "ABORTED", "EXPIRED"].includes(previous.status))
      return reconcile(env, order, previous);
  } catch (error) {
    if (error.providerCode !== "NOT_FOUND_PAYMENT") throw error;
  }
  if (now() - order.created_at > 86400)
    fail(
      409,
      "오래된 미확정 주문은 운영자 확인이 필요합니다. 자동 재승인을 중단했습니다.",
    );
  const billingKey = await decryptBillingKey(
    subscription.billing_cipher,
    env.BILLING_ENCRYPTION_KEY,
    order.user_id,
  );
  const payment = await toss(
    env,
    true,
    "/v1/billing/" + encodeURIComponent(billingKey),
    {
      customerKey: subscription.customer_key,
      amount: order.amount,
      orderId: order.id,
      orderName: "BigBunGi AI 월 구독",
    },
    order.id,
  );
  return reconcile(env, order, payment);
}

export async function billingRoute(request, env, user, path) {
  // Reading receipts and reserving cancellation remain available while paused.
  if (path.startsWith("/billing/") && request.method !== "GET" &&
      path !== "/billing/cancel" && !paymentsEnabled(env))
    fail(503, "결제 서비스를 준비 중입니다. 무료 학습은 계속 이용할 수 있습니다.");
  if (path === "/billing/orders" && request.method === "GET")
    return json({
      orders: (
        await stmt(
          env,
          "SELECT id,product,amount,status,created_at,period_end FROM orders WHERE user_id=? ORDER BY created_at DESC LIMIT 50",
          user.id,
        ).all()
      ).results,
    });
  if (path === "/billing/orders" && request.method === "POST") {
    const { product } = await body(request, 4096);
    if (!["ad_free", "subscription"].includes(product))
      fail(400, "상품을 확인해 주세요.");
    const billing = product === "subscription",
      config = keys(env, billing),
      rights = await entitlements(env, user.id);
    if (!billing && rights.permanentAdFree)
      fail(409, "이미 광고 영구 제거를 보유하고 있습니다.");
    if (billing && rights.subscription?.period_end > now())
      fail(409, "현재 구독 기간이 남아 있습니다.");
    if (
      billing &&
      (await stmt(
        env,
        "SELECT id FROM orders WHERE user_id=? AND product='renewal' AND status='pending'",
        user.id,
      ).first())
    )
      fail(409, "갱신 결제 확인이 먼저 필요합니다.");
    const id = uuid(),
      amount = billing ? rights.firstMonthPrice : 4900;
    await stmt(
      env,
      "INSERT OR IGNORE INTO orders(id,user_id,product,amount,created_at) VALUES(?,?,?,?,?)",
      id,
      user.id,
      product,
      amount,
      now(),
    ).run();
    if (billing)
      await stmt(
        env,
        "UPDATE orders SET amount=? WHERE user_id=? AND product='subscription' AND status='pending' AND NOT EXISTS(SELECT 1 FROM billing_intents i WHERE i.id=orders.id AND i.billing_cipher IS NOT NULL)",
        amount,
        user.id,
      ).run();
    const order = await stmt(
      env,
      "SELECT * FROM orders WHERE user_id=? AND product=? AND status='pending'",
      user.id,
      product,
    ).first();
    if (billing) {
      await stmt(
        env,
        "INSERT INTO subscriptions(user_id,customer_key) VALUES(?,?) ON CONFLICT(user_id) DO NOTHING",
        user.id,
        "customer_" + user.id,
      ).run();
      await stmt(
        env,
        "INSERT OR IGNORE INTO billing_intents(id,customer_key) VALUES(?,?)",
        order.id,
        "customer_" + user.id,
      ).run();
    }
    return json({
      orderId: order.id,
      amount: order.amount,
      product,
      clientKey: config.client,
      customerKey: "customer_" + user.id,
      successUrl:
        env.APP_ORIGIN +
        (billing
          ? "/billing/billing-success?orderId=" + order.id
          : "/billing/success"),
      failUrl: env.APP_ORIGIN + "/billing/fail",
      testMode: env.PAYMENTS_MODE !== "live",
    });
  }
  if (path === "/billing/confirm" && request.method === "POST") {
    const input = await body(request, 4096),
      order = await ownOrder(env, user.id, input.orderId);
    if (
      order.product !== "ad_free" ||
      input.amount !== order.amount ||
      typeof input.paymentKey !== "string" ||
      input.paymentKey.length > 200
    )
      fail(400, "결제 요청이 주문과 일치하지 않습니다.");
    if (order.status !== "pending") return json({ order });
    let payment;
    try {
      payment = await toss(
        env,
        false,
        "/v1/payments/confirm",
        {
          paymentKey: input.paymentKey,
          orderId: order.id,
          amount: order.amount,
        },
        order.id,
      );
    } catch (error) {
      if (error.providerCode !== "ALREADY_PROCESSED_PAYMENT") throw error;
      payment = await retrieve(env, order);
    }
    return json({ order: await reconcile(env, order, payment) });
  }
  if (path === "/billing/authorize" && request.method === "POST") {
    const input = await body(request, 4096),
      order = await ownOrder(env, user.id, input.orderId);
    if (order.product !== "subscription") fail(400, "구독 주문이 아닙니다.");
    if (order.status !== "pending") return json({ order });
    keys(env, true);
    let intent = await stmt(
      env,
      "SELECT * FROM billing_intents WHERE id=?",
      order.id,
    ).first();
    if (!intent || input.customerKey !== intent.customer_key)
      fail(400, "결제 고객이 일치하지 않습니다.");
    if (!intent.billing_cipher) {
      if (
        typeof input.authKey !== "string" ||
        !input.authKey ||
        input.authKey.length > 512
      )
        fail(400, "카드 인증 정보가 필요합니다.");
      const result = await toss(
        env,
        true,
        "/v1/billing/authorizations/issue",
        { authKey: input.authKey, customerKey: intent.customer_key },
        "issue-" + order.id,
      );
      if (
        result.customerKey !== intent.customer_key ||
        typeof result.billingKey !== "string"
      )
        fail(409, "카드 등록 결과가 일치하지 않습니다.");
      const cipher = await encryptBillingKey(
        result.billingKey,
        env.BILLING_ENCRYPTION_KEY,
        user.id,
      );
      await stmt(
        env,
        "UPDATE billing_intents SET billing_cipher=? WHERE id=? AND billing_cipher IS NULL",
        cipher,
        order.id,
      ).run();
      intent = await stmt(
        env,
        "SELECT * FROM billing_intents WHERE id=?",
        order.id,
      ).first();
    }
    await stmt(
      env,
      "UPDATE subscriptions SET billing_cipher=?,status='pending',cancel_at_period_end=0 WHERE user_id=? AND (period_end IS NULL OR period_end<=?)",
      intent.billing_cipher,
      user.id,
      now(),
    ).run();
    return json({ order: await charge(env, order, intent) });
  }
  if (path === "/billing/cancel" && request.method === "POST") {
    await stmt(
      env,
      "UPDATE subscriptions SET status='cancelling',cancel_at_period_end=1 WHERE user_id=? AND status IN ('active','past_due')",
      user.id,
    ).run();
    return json({ entitlements: await entitlements(env, user.id) });
  }
  if (path === "/billing/refund" && request.method === "POST") {
    const input = await body(request, 4096),
      order = await ownOrder(env, user.id, input.orderId);
    if (order.status === "refunded") return json({ order });
    if (order.status !== "paid" || !order.payment_key)
      fail(409, "승인된 주문만 전액 환불할 수 있습니다.");
    const payment = await toss(
      env,
      order.product !== "ad_free",
      "/v1/payments/" + encodeURIComponent(order.payment_key) + "/cancel",
      { cancelReason: "사용자 전액 환불 요청" },
      "refund-" + order.id,
    );
    return json({ order: await reconcile(env, order, payment) });
  }
  if (path === "/billing/reconcile" && request.method === "POST") {
    const input = await body(request, 4096),
      order = await ownOrder(env, user.id, input.orderId);
    return json({
      order: await reconcile(env, order, await retrieve(env, order)),
    });
  }
  return null;
}
export async function webhook(request, env) {
  if (!paymentsEnabled(env)) fail(503, "결제 서비스를 준비 중입니다.");
  const { event, requireMerchant } = await verifiedWebhook(request, env);
  if (event.eventType !== "PAYMENT_STATUS_CHANGED") return json({ ignored: true });
  const id = event.data?.orderId;
  if (typeof id !== "string" || !/^[A-Za-z0-9_-]{6,64}$/.test(id))
    fail(400, "주문 정보가 필요합니다.");
  const order = await stmt(
    env,
    "SELECT * FROM orders WHERE id=?",
    id,
  ).first();
  if (!order) return json({ ignored: true });
  requireMerchant(order.product);
  // Webhook bodies are untrusted. Only the authenticated provider lookup can grant/revoke.
  const result = await reconcile(env, order, await retrieve(env, order));
  await stmt(
    env,
    "INSERT OR IGNORE INTO webhook_events VALUES(?,?,?)",
    await sha256(JSON.stringify(event)),
    order.id,
    now(),
  ).run();
  return json({ status: result.status });
}
export async function renewSubscriptions(env) {
  if (!paymentsEnabled(env)) return [];
  const at = now();
  await stmt(
    env,
    "UPDATE subscriptions SET status='ended',billing_cipher=NULL WHERE status='cancelling' AND period_end<=?",
    at,
  ).run();
  const due = (
    await stmt(
      env,
      "SELECT * FROM subscriptions WHERE status IN ('active','past_due') AND period_end<=? AND billing_cipher IS NOT NULL LIMIT 100",
      at,
    ).all()
  ).results;
  const results = [];
  for (const subscription of due) {
    const id =
      "renew_" +
      (
        await sha256(subscription.user_id + ":" + subscription.period_end)
      ).slice(0, 48);
    await stmt(
      env,
      "INSERT OR IGNORE INTO orders(id,user_id,product,amount,created_at,period_start,period_end) VALUES(?,?,'renewal',6900,?,?,?)",
      id,
      subscription.user_id,
      at,
      subscription.period_end,
      nextMonth(subscription.period_end),
    ).run();
    const order = await stmt(
      env,
      "SELECT * FROM orders WHERE id=?",
      id,
    ).first();
    try {
      const result = await charge(env, order, subscription);
      results.push(result);
      if (["failed", "refunded"].includes(result.status))
        await stmt(
          env,
          "UPDATE subscriptions SET status='ended',billing_cipher=NULL WHERE user_id=? AND current_order_id=?",
          subscription.user_id,
          subscription.current_order_id,
        ).run();
    } catch {
      await stmt(
        env,
        "UPDATE subscriptions SET status='past_due' WHERE user_id=? AND status='active' AND current_order_id=?",
        subscription.user_id,
        subscription.current_order_id,
      ).run();
      results.push({ id, status: "needs_reconciliation" });
    }
  }
  return results;
}
