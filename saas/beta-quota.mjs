import { stmt } from "./common.mjs";
import { AI_ACCOUNT_LIMIT, AI_WINDOW_SECONDS } from "../shared/ai-limits.mjs";

// A domain-separated keyed digest lets us enforce a short rejoin cooldown
// without retaining the deleted profile, email, Google sub or prompts.
async function subjectKey(env, sub) {
  const encode = value => new TextEncoder().encode(value);
  if (!env.GOOGLE_CLIENT_SECRET) throw new Error("Google identity unavailable");
  const key = await crypto.subtle.importKey(
    "raw", encode(env.GOOGLE_CLIENT_SECRET), { name: "HMAC", hash: "SHA-256" }, false, ["sign"],
  );
  const digest = await crypto.subtle.sign("HMAC", key, encode("bigbungi:beta-quota:v1:" + sub));
  return btoa(String.fromCharCode(...new Uint8Array(digest)));
}

// Run inside the deletion transaction so an in-flight completion cannot be lost.
export async function preserveUsage(env, user) {
  return stmt(env,
    `INSERT OR REPLACE INTO ai_beta_deletions(subject_key,used,last_request,expires_at)
     SELECT ?, ?-remaining, MAX(
       COALESCE((SELECT MAX(created_at) FROM ai_requests WHERE user_id=?),0),
       COALESCE((SELECT last_request FROM ai_rejoin_cooldowns WHERE user_id=?),0)
     ), unixepoch()+30*86400 FROM credit_grants
     WHERE user_id=? AND kind='signup' AND id=? AND (remaining<? OR
       EXISTS(SELECT 1 FROM ai_requests WHERE user_id=? AND created_at>unixepoch()-?) OR
       EXISTS(SELECT 1 FROM ai_rejoin_cooldowns WHERE user_id=? AND last_request>unixepoch()-?))`,
    await subjectKey(env, user.google_sub), AI_ACCOUNT_LIMIT, user.id, user.id,
    user.id, "signup:" + user.id, AI_ACCOUNT_LIMIT, user.id, AI_WINDOW_SECONDS, user.id, AI_WINDOW_SECONDS,
  );
}

// Applied between upserting the user and issuing the first session in one batch.
// MIN prevents any retry or simultaneous login from adding back spent uses.
export async function restoreUsage(env, sub) {
  const key = await subjectKey(env, sub);
  return [
    stmt(env, `UPDATE credit_grants SET remaining=MIN(remaining,?-
      (SELECT used FROM ai_beta_deletions WHERE subject_key=?))
      WHERE user_id=(SELECT id FROM users WHERE google_sub=?) AND kind='signup'
      AND EXISTS(SELECT 1 FROM ai_beta_deletions WHERE subject_key=? AND expires_at>unixepoch())`,
      AI_ACCOUNT_LIMIT, key, sub, key),
    stmt(env, `INSERT OR REPLACE INTO ai_rejoin_cooldowns(user_id,last_request)
      SELECT u.id,d.last_request FROM users u JOIN ai_beta_deletions d ON d.subject_key=?
      WHERE u.google_sub=? AND d.expires_at>unixepoch() AND d.last_request>unixepoch()-?`,
      key, sub, AI_WINDOW_SECONDS),
    stmt(env, "DELETE FROM ai_beta_deletions WHERE subject_key=?", key),
  ];
}

// Per-service circuit breaker. Reserve the worst-case number of model calls
// before starting any work. Never refund provider capacity on client cancellation.
export const DAILY_CALLS = { practice: 1000, home: 500 };

export async function reserveProviderCalls(env, provider, calls) {
  const limit = DAILY_CALLS[provider];
  if (!Number.isSafeInteger(calls) || calls < 1 || calls > limit) return false;
  const result = await stmt(env,
    `INSERT INTO ai_provider_budget(provider,day,calls) VALUES(?,unixepoch()/86400,?)
     ON CONFLICT(provider) DO UPDATE SET day=excluded.day,
       calls=CASE WHEN day=excluded.day THEN calls+excluded.calls ELSE excluded.calls END
     WHERE day<excluded.day OR (day=excluded.day AND calls+excluded.calls<=?)`,
    provider, calls, limit).run();
  return result.meta.changes === 1;
}
