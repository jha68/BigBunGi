import { AI_RECOVERY_SECONDS, validAIRequestId } from "../shared/ai-recovery.mjs";
import { FIRST_MONTH_DISCOUNT_PRICE, MONTHLY_PRICE } from "../shared/pricing.mjs";
import { now, stmt, fail, json } from "./common.mjs";
import { conversationEpoch, readAIRequest, storedAI, unavailableAI } from "./ai-responses.mjs";
import { AI_GENERATION_RATE, MAX_PENDING } from "./ai-policy.mjs";

const RESERVATION_SECONDS = 120;
const pendingResponse = () => json({ error: "같은 요청을 처리 중입니다.", pending: true }, 409);

export async function entitlements(env, userId) {
  const at = now();
  const rows = (
    await stmt(
      env,
      `SELECT g.*, (SELECT COUNT(*) FROM ai_requests a WHERE a.grant_id=g.id AND a.status='pending' AND a.expires_at>?) AS reserved FROM credit_grants g WHERE g.user_id=? AND (g.expires_at IS NULL OR g.expires_at>?)`,
      at,
      userId,
      at,
    ).all()
  ).results;
  const monthly = rows
    .filter((x) => x.kind === "monthly")
    .reduce((sum, x) => sum + Math.max(0, x.remaining - x.reserved), 0);
  const permanent = rows
    .filter((x) => x.kind !== "monthly")
    .reduce((sum, x) => sum + Math.max(0, x.remaining - x.reserved), 0);
  const paid = await stmt(
    env,
    "SELECT id FROM orders WHERE user_id=? AND product='ad_free' AND status='paid' LIMIT 1",
    userId,
  ).first();
  const subscription = await stmt(
    env,
    "SELECT status,period_end FROM subscriptions WHERE user_id=?",
    userId,
  ).first();
  const user = await stmt(env, "SELECT first_subscribed_at FROM users WHERE id=?", userId).first();
  return {
    monthly,
    permanent,
    total: monthly + permanent,
    permanentAdFree: !!paid,
    adFree: !!paid || !!(subscription?.period_end > at && subscription.status !== "ended"),
    subscription,
    firstMonthPrice: paid && !user.first_subscribed_at ? FIRST_MONTH_DISCOUNT_PRICE : MONTHLY_PRICE,
  };
}

function slowDown(seconds) {
  return json({ error: "AI 요청이 많습니다. 잠시 후 다시 시도해 주세요." }, 429, {
    "Retry-After": String(seconds),
  });
}

export async function cancelAI(env, userId, id) {
  if (!validAIRequestId(id)) fail(400, "요청 ID를 확인해 주세요.");
  // A cancellation can arrive before its POST. Limit new early-cancel records
  // independently and always let an existing reservation be cancelled.
  const limit = await env.AI_GENERATION_LIMITER.limit({ key: "cancel:" + userId });
  if (!limit.success) {
    const previous = await storedAI(env, userId, id);
    if (previous.status === "new") return slowDown(AI_GENERATION_RATE.period);
    if (previous.status !== "pending") return json(previous);
  }
  await env.DB.batch([
    stmt(
      env,
      `INSERT OR IGNORE INTO ai_cancellations SELECT ?,?,?
       WHERE NOT EXISTS(SELECT 1 FROM ai_requests WHERE user_id=? AND id=?)`,
      userId,
      id,
      now(),
      userId,
      id,
    ),
    stmt(
      env,
      "UPDATE ai_requests SET status='cancelled' WHERE user_id=? AND id=? AND status='pending'",
      userId,
      id,
    ),
  ]);
  // Completion and cancellation linearize in D1. A completed answer remains retrievable.
  return json(await storedAI(env, userId, id));
}

async function replayRequest(env, userId, { requestId, fingerprint }) {
  const existing = await readAIRequest(env, userId, requestId);
  if (!existing) return null;
  const recovered = existing.result;
  if (["deleted", "expired"].includes(recovered.status)) return json(unavailableAI(recovered), 410);
  if (existing.fingerprint !== fingerprint) fail(409, "같은 요청 ID의 내용이 달라졌습니다.");
  if (recovered.status === "succeeded") return json({ ...recovered, replayed: true });
  if (recovered.status === "pending") return pendingResponse();
  return json(
    {
      error: "종료된 요청입니다. 새 요청으로 다시 시도해 주세요.",
      terminal: true,
    },
    409,
  );
}

async function reservationFailure(env, userId, { requestId, conversationId, epoch }, at) {
  const currentEpoch = await conversationEpoch(env, userId, conversationId);
  if (currentEpoch !== epoch)
    return json(
      {
        error: "대화가 삭제되었습니다. 최신 대화를 불러온 뒤 새 질문을 작성해 주세요.",
        unavailable: "deleted",
        status: "deleted",
      },
      409,
    );
  if (await stmt(env, "SELECT id FROM ai_requests WHERE user_id=? AND id=?", userId, requestId).first())
    return pendingResponse();
  if (
    await stmt(env, "SELECT id FROM ai_cancellations WHERE user_id=? AND id=?", userId, requestId).first()
  )
    return json({ error: "취소된 요청입니다.", terminal: true }, 409);
  const pending = await stmt(
    env,
    "SELECT COUNT(*) AS n FROM ai_requests WHERE user_id=? AND status='pending' AND expires_at>?",
    userId,
    at,
  ).first();
  if (pending.n >= MAX_PENDING) return slowDown(5);
  return json(
    {
      error: "사용 가능한 AI 횟수가 없습니다. 이용권에서 잔여 횟수를 확인해 주세요.",
      terminal: true,
    },
    402,
  );
}

// A non-null response ends the request before any provider call. A successful
// reservation and its recovery metadata must be written in the same D1 batch.
export async function reserveAI(env, userId, request) {
  const replay = await replayRequest(env, userId, request);
  if (replay) return replay;
  const { requestId, fingerprint, conversationId, epoch } = request;
  // Replays above are free and remain available while generation is throttled.
  const limit = await env.AI_GENERATION_LIMITER.limit({ key: "generate:" + userId });
  if (!limit.success) return slowDown(AI_GENERATION_RATE.period);
  const at = now();
  const [reserved] = await env.DB.batch([
    stmt(
      env,
      `INSERT OR IGNORE INTO ai_requests(user_id,id,fingerprint,status,grant_id,created_at,expires_at)
    SELECT ?,?,?,'pending',g.id,?,? FROM credit_grants g
    WHERE g.user_id=? AND (g.expires_at IS NULL OR g.expires_at>?)
      AND g.remaining > (SELECT COUNT(*) FROM ai_requests a WHERE a.grant_id=g.id AND a.status='pending' AND a.expires_at>?)
      AND NOT EXISTS(SELECT 1 FROM ai_cancellations WHERE user_id=? AND id=?)
      AND (SELECT COUNT(*) FROM ai_requests WHERE user_id=? AND status='pending' AND expires_at>?) < ?
      AND COALESCE((SELECT epoch FROM conversation_epochs WHERE user_id=? AND conversation_id=?),0)=?
    ORDER BY CASE g.kind WHEN 'monthly' THEN 0 ELSE 1 END, g.expires_at, g.id LIMIT 1`,
      userId,
      requestId,
      fingerprint,
      at,
      at + RESERVATION_SECONDS,
      userId,
      at,
      at,
      userId,
      requestId,
      userId,
      at,
      MAX_PENDING,
      userId,
      conversationId,
      epoch,
    ),
    stmt(
      env,
      `INSERT OR IGNORE INTO ai_request_context(user_id,request_id,conversation_id,epoch,body_expires_at)
    SELECT ?,?,?,?,? WHERE EXISTS(SELECT 1 FROM ai_requests WHERE user_id=? AND id=? AND fingerprint=? AND status='pending')`,
      userId,
      requestId,
      conversationId,
      epoch,
      at + AI_RECOVERY_SECONDS,
      userId,
      requestId,
      fingerprint,
    ),
  ]);

  return reserved.meta.changes ? null : reservationFailure(env, userId, request, at);
}

export async function hasActiveReservation(env, userId, requestId) {
  return Boolean(
    await stmt(
      env,
      "SELECT 1 FROM ai_requests WHERE user_id=? AND id=? AND status='pending' AND expires_at>?",
      userId,
      requestId,
      now(),
    ).first(),
  );
}

// Only the pending → succeeded transition triggers a debit in D1.
export async function completeAI(env, userId, requestId, text) {
  const output = { text, truncated: false, requestId };
  const completed = await stmt(
    env,
    "UPDATE ai_requests SET status='succeeded',response=? WHERE user_id=? AND id=? AND status='pending' AND expires_at>?",
    JSON.stringify(output),
    userId,
    requestId,
    now(),
  ).run();
  if (!completed.meta.changes)
    return json(
      {
        error: "취소되거나 만료된 요청입니다. 횟수는 차감되지 않았습니다.",
        terminal: true,
      },
      409,
    );
  return json(output);
}

export async function failAI(env, userId, requestId) {
  const failed = await stmt(
    env,
    "UPDATE ai_requests SET status='failed' WHERE user_id=? AND id=? AND status='pending'",
    userId,
    requestId,
  ).run();
  if (!failed.meta.changes) {
    const current = await storedAI(env, userId, requestId);
    if (current.status === "succeeded") return json({ ...current, replayed: true });
    if (["deleted", "expired"].includes(current.status)) return json(unavailableAI(current), 410);
    if (current.status === "cancelled") return json({ error: "취소된 요청입니다.", terminal: true }, 409);
  }
  return json(
    {
      error: "AI 응답이 완료되지 않았습니다. 횟수는 차감되지 않았습니다. 다시 시도해 주세요.",
      terminal: true,
    },
    502,
  );
}
