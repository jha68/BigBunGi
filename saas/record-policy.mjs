import { json } from "./common.mjs";

// A tab normally saves at most twice a second. Keep autosaves, recovery reads,
// conversation edits, and the more expensive aggregate queries independent.
export const RECORD_RATE = { limit: 40, period: 10 };
export const BULK_RECORD_RATE = { limit: 10, period: 10 };

export async function limitRecordRequest(env, userId, path, method) {
  let group, bulk = false;
  if (path === "/api/state/import" && method === "POST") {
    group = "import";
    bulk = true;
  } else if (path === "/api/conversations" && method === "GET") {
    group = "summary";
    bulk = true;
  } else if (path === "/api/state") group = "state";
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
