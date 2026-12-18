import { json } from "./common.mjs";

// A tab normally saves at most twice a second. Keep autosaves, recovery reads,
// conversation edits, and the more expensive aggregate queries independent.
export const RECORD_RATE = { limit: 40, period: 10 };
export const BULK_RECORD_RATE = { limit: 10, period: 10 };

// Bound D1 session lookups before we know the account. Group all request IDs
// together. AI retries should not lock a shared IP out of login or cancellation.
export async function limitAccountLookup(env, request, path) {
  let group;
  if (path === "/api/session") group = "session";
  else if (path === "/api/auth/google/callback") group = "callback";
  else if (path === "/api/ai-consent") group = "ai-consent:" + request.method;
  else if (path === "/api/ai") group = "generate";
  else if (/^\/api\/ai\/[^/]+$/.test(path)) group = "recover";
  else return null;
  const ip = request.headers.get("CF-Connecting-IP") || "unknown";
  const { success } = await env.RECORD_LIMITER.limit({ key: `api-ip:${group}:${ip}` });
  if (success) return null;
  return json(
    { error: `요청이 많습니다. ${RECORD_RATE.period}초 후 다시 시도해 주세요.` },
    429, { "Retry-After": String(RECORD_RATE.period) },
  );
}

export async function limitRecordRequest(env, userId, path, method) {
  let group, bulk = false;
  if (path === "/api/state/import" && method === "POST") {
    group = "import";
    bulk = true;
  } else if (path === "/api/conversations" && method === "GET") {
    group = "summary";
    bulk = true;
  } else if (path === "/api/ai-consent") group = "ai-consent";
  else if (path === "/api/state") group = "state";
  else if (path.startsWith("/api/conversations/")) group = "turns";
  else return null;

  const limiter = bulk ? env.BULK_RECORD_LIMITER : env.RECORD_LIMITER;
  const { success } = await limiter.limit({ key: group + ":" + method + ":" + userId });
  if (success) return null;
  const delay = (bulk ? BULK_RECORD_RATE : RECORD_RATE).period;
  return json(
    { error: `학습 기록 요청이 많습니다. ${delay}초 후 다시 시도해 주세요.` },
    429, { "Retry-After": String(delay) },
  );
}
