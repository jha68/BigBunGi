import { stmt, now } from "./common.mjs";
export const AI_RECOVERY_SECONDS = 24 * 60 * 60;
export const validConversationId = id => /^(home|t[123]-\d{2}|r\d{2}-\d{2})$/.test(id || "");
export async function conversationEpoch(env, userId, id) {
  return (await stmt(env, "SELECT epoch FROM conversation_epochs WHERE user_id=? AND conversation_id=?", userId, id).first())?.epoch || 0;
}
export async function storedAI(env, userId, id, at = now()) {
  const row = await stmt(env, `SELECT a.*,c.body_expires_at,c.deleted_at FROM ai_requests a
    LEFT JOIN ai_request_context c ON c.user_id=a.user_id AND c.request_id=a.id WHERE a.user_id=? AND a.id=?`, userId, id).first();
  if (!row) {
    const cancelled = await stmt(env, "SELECT id FROM ai_cancellations WHERE user_id=? AND id=?", userId, id).first();
    return { status: cancelled ? "cancelled" : "new" };
  }
  if (row.deleted_at || (row.status === "succeeded" && !row.body_expires_at)) return { status: "deleted", requestId: id };
  if (row.status === "succeeded" && row.body_expires_at <= at) return { status: "expired", requestId: id };
  if (row.status === "succeeded" && !row.response) return { status: "deleted", requestId: id };
  if (row.status === "succeeded") return { status: "succeeded", ...JSON.parse(row.response) };
  return { status: row.status === "pending" && row.expires_at <= at ? "failed" : row.status };
}
export const unavailableAI = result => ({ ...result, unavailable: result.status,
  error: result.status === "deleted" ? "삭제된 답변입니다. 같은 요청으로 다시 생성하거나 차감하지 않습니다. 새 질문을 작성해 주세요."
    : "답변 복구 기간(24시간)이 지났습니다. 저장된 대화를 확인하거나 새 질문을 작성해 주세요." });
export async function expireResponses(env, at = now()) {
  return stmt(env, `UPDATE ai_requests SET response=NULL WHERE response IS NOT NULL AND
    (NOT EXISTS(SELECT 1 FROM ai_request_context c WHERE c.user_id=ai_requests.user_id AND c.request_id=ai_requests.id)
    OR EXISTS(SELECT 1 FROM ai_request_context c WHERE c.user_id=ai_requests.user_id AND c.request_id=ai_requests.id AND (c.body_expires_at<=? OR c.deleted_at IS NOT NULL)))`, at).run();
}
