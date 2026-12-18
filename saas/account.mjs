import { preserveUsage } from "./beta-quota.mjs";
import { body, fail, json, now, stmt } from "./common.mjs";
import { sessionCookie } from "./auth.mjs";

export async function deleteAccount(request, env, user) {
  const input = await body(request, 4096);
  if (input.confirmation !== user.email)
    fail(400, "현재 계정의 이메일 주소를 정확히 입력해 주세요.");
  // Free-beta self-service deletion. Financial records require a separate
  // retention/refund workflow; never silently erase them or a billing key.
  const order = await stmt(env, "SELECT id FROM orders WHERE user_id=? LIMIT 1", user.id).first();
  const subscription = await stmt(env, "SELECT user_id FROM subscriptions WHERE user_id=?", user.id).first();
  if (order || subscription)
    fail(409, "이전 계정 기록을 확인해야 합니다. 문의하기에서 탈퇴를 요청해 주세요.");
  try {
    await env.DB.batch([
      await preserveUsage(env, user),
      stmt(env, "INSERT INTO deleted_accounts VALUES(?,?)", user.id, now()),
      ...["guest_imports", "ai_requests", "ai_cancellations", "records", "sessions", "account_agreements", "legacy_imports", "credit_grants"].map(
        (table) => stmt(env, `DELETE FROM ${table} WHERE user_id=?`, user.id),
      ),
      // Foreign keys roll back the whole batch if a concurrent checkout adds
      // an order/subscription. Do not delete those rows to work around it.
      stmt(env, "DELETE FROM users WHERE id=?", user.id),
    ]);
  } catch {
    fail(409, "계정 상태가 변경되어 탈퇴를 완료하지 못했습니다. 새로고침 후 다시 확인하거나 문의해 주세요.");
  }
  return json({ deleted: true }, 200, { "Set-Cookie": sessionCookie("", 0) });
}
