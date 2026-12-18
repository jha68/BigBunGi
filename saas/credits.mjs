import { AI_TRANSFER_VERSION } from "../shared/service-policy.mjs";
import { requireAIConsent } from "./ai-consent.mjs";
import { AI_RECOVERY_SECONDS, validAIRequestId } from "../shared/ai-recovery.mjs";
import { AI_ACCOUNT_LIMIT, AI_WINDOW_LIMIT, AI_WINDOW_SECONDS } from "../shared/ai-limits.mjs";
import { now, stmt, fail, json } from "./common.mjs";
import { conversationEpoch, readAIRequest, storedAI, unavailableAI } from "./ai-responses.mjs";
import { AI_GENERATION_RATE, MAX_PENDING } from "./ai-policy.mjs";

const RESERVATION_SECONDS = 120;
const pendingResponse = () => json({ error: "같은 요청을 처리 중입니다.", pending: true }, 409);

export async function entitlements(env, userId) {
  // Only the signup grant is spendable in beta. Retain historical order
  // records for their owners, but never add them to the beta allowance.
  const grant = await stmt(
    env,
    `SELECT remaining,
      (SELECT COUNT(*) FROM ai_requests WHERE user_id=? AND status='pending'
        AND expires_at>unixepoch()) AS pending
     FROM credit_grants WHERE user_id=? AND kind='signup' AND id=?`,
    userId, userId, "signup:" + userId,
  ).first();
  const remaining = Math.min(AI_ACCOUNT_LIMIT, grant?.remaining ?? 0);
  return {
    total: Math.max(0, remaining - (grant?.pending ?? 0)),
    used: AI_ACCOUNT_LIMIT - remaining,
    limit: AI_ACCOUNT_LIMIT,
  };
}

function windowExceeded(seconds) {
  return json({
    error: `AI는 최근 ${AI_WINDOW_SECONDS / 60}분 동안 최대 ${AI_WINDOW_LIMIT}회 요청할 수 있습니다. ${seconds}초 후 다시 시도해 주세요.`,
    retryAfter: seconds,
  }, 429, { "Retry-After": String(seconds) });
}

// The trigger in 0007 serializes admission in D1. Read the release time
// only on rejection. An old account may already have more than 10 attempts.
async function windowWait(env, userId) {
  const { wait } = await stmt(env,
    `SELECT MAX(
       COALESCE((SELECT created_at FROM ai_requests WHERE user_id=?
         ORDER BY created_at DESC LIMIT 1 OFFSET ?),0),
       COALESCE((SELECT last_request FROM ai_rejoin_cooldowns WHERE user_id=?),0)
     ) + ? - unixepoch() AS wait`,
    userId, AI_WINDOW_LIMIT - 1, userId, AI_WINDOW_SECONDS,
  ).first();
  return Math.max(0, wait);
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

async function reservationFailure(env, userId, { requestId, conversationId, epoch, provider }) {
  await requireAIConsent(env, userId, provider);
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
  const rights = await entitlements(env, userId);
  if (rights.used < AI_ACCOUNT_LIMIT) {
    const wait = await windowWait(env, userId);
    // The last slot may have reopened between the rejected INSERT and this read.
    return wait ? windowExceeded(wait) : slowDown(5);
  }
  return json(
    {
      error: `무료 베타의 계정당 AI ${AI_ACCOUNT_LIMIT}회를 모두 사용했습니다. 문제 풀이와 직접 노트 작성은 계속 이용할 수 있습니다.`,
      terminal: true,
    },
    403,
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
  if (!limit.success) {
    const wait = await windowWait(env, userId);
    return wait ? windowExceeded(wait) : slowDown(AI_GENERATION_RATE.period);
  }
  const at = now();
  const [reserved] = await env.DB.batch([
    stmt(
      env,
      `INSERT OR IGNORE INTO ai_requests(user_id,id,fingerprint,status,grant_id,created_at,expires_at)
    SELECT ?,?,?,'pending',g.id,unixepoch(),unixepoch()+? FROM credit_grants g
    WHERE g.user_id=? AND g.kind='signup' AND g.id=?
      AND EXISTS(SELECT 1 FROM ai_transfer_consents c WHERE c.user_id=g.user_id AND c.provider=? AND c.version=?)
      AND (SELECT COUNT(*) FROM ai_requests a WHERE a.user_id=g.user_id
           AND a.status='pending' AND a.expires_at>unixepoch()) < MIN(g.remaining,?)
      AND NOT EXISTS(SELECT 1 FROM ai_cancellations WHERE user_id=? AND id=?)
      AND COALESCE((SELECT epoch FROM conversation_epochs WHERE user_id=? AND conversation_id=?),0)=?`,
      userId,
      requestId,
      fingerprint,
      RESERVATION_SECONDS,
      userId,
      "signup:" + userId,
      request.provider,
      AI_TRANSFER_VERSION,
      MAX_PENDING,
      userId,
      requestId,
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

  return reserved.meta.changes ? null : reservationFailure(env, userId, request);
}

export async function hasActiveReservation(env, userId, requestId) {
  return Boolean(
    await stmt(
      env,
      "SELECT 1 FROM ai_requests WHERE user_id=? AND id=? AND status='pending' AND expires_at>unixepoch()",
      userId,
      requestId,
    ).first(),
  );
}

// Only the pending → succeeded transition triggers a debit in D1.
export async function completeAI(env, userId, requestId, text) {
  const output = { text, truncated: false, requestId };
  const completed = await stmt(
    env,
    "UPDATE ai_requests SET status='succeeded',response=? WHERE user_id=? AND id=? AND status='pending' AND expires_at>unixepoch()",
    JSON.stringify(output),
    userId,
    requestId,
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
