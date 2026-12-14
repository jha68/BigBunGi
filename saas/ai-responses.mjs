import { stmt, now } from "./common.mjs";
import { recoveryMessage } from "../shared/ai-recovery.mjs";

export async function conversationEpoch(env, userId, id) {
  return (
    (
      await stmt(
        env,
        "SELECT epoch FROM conversation_epochs WHERE user_id=? AND conversation_id=?",
        userId,
        id,
      ).first()
    )?.epoch || 0
  );
}
// Read the fingerprint and result from one snapshot so that a concurrent
// completion or deletion cannot change which version a retry sees.
export async function readAIRequest(env, userId, id, at = now()) {
  const row = await stmt(
    env,
    `SELECT a.fingerprint, a.status, a.expires_at, a.response, c.body_expires_at, c.deleted_at
    FROM ai_requests a LEFT JOIN ai_request_context c ON c.user_id=a.user_id AND c.request_id=a.id
    WHERE a.user_id=? AND a.id=?`,
    userId,
    id,
  ).first();
  if (!row) return null;
  return { fingerprint: row.fingerprint, result: recoveryResult(row, id, at) };
}

function recoveryResult(row, id, at) {
  if (row.deleted_at || (row.status === "succeeded" && !row.body_expires_at))
    return { status: "deleted", requestId: id };
  if (row.status === "succeeded" && row.body_expires_at <= at)
    return { status: "expired", requestId: id };
  if (row.status === "succeeded" && !row.response) return { status: "deleted", requestId: id };
  if (row.status === "succeeded") return { status: "succeeded", ...JSON.parse(row.response) };
  return { status: row.status === "pending" && row.expires_at <= at ? "failed" : row.status };
}

export async function storedAI(env, userId, id, at = now()) {
  const saved = await readAIRequest(env, userId, id, at);
  if (saved) return saved.result;
  const cancelled = await stmt(
    env,
    "SELECT id FROM ai_cancellations WHERE user_id=? AND id=?",
    userId,
    id,
  ).first();
  return { status: cancelled ? "cancelled" : "new" };
}

export function unavailableAI(result) {
  return { ...result, unavailable: result.status, error: recoveryMessage(result.status) };
}

export async function expireResponses(env, at = now()) {
  return stmt(
    env,
    `UPDATE ai_requests SET response=NULL WHERE response IS NOT NULL AND
    (NOT EXISTS(SELECT 1 FROM ai_request_context c WHERE c.user_id=ai_requests.user_id AND c.request_id=ai_requests.id)
    OR EXISTS(SELECT 1 FROM ai_request_context c WHERE c.user_id=ai_requests.user_id AND c.request_id=ai_requests.id AND (c.body_expires_at<=? OR c.deleted_at IS NOT NULL)))`,
    at,
  ).run();
}
