import { AI_TRANSFER_VERSION } from "../shared/service-policy.mjs";
import { body, fail, json, stmt } from "./common.mjs";
import { homeAiEnabled, practiceAiProvider } from "./features.mjs";

export async function aiConsent(request, env, userId) {
  const current = stmt(env,
    "SELECT provider FROM ai_transfer_consents WHERE user_id=? AND version=? ORDER BY provider",
    userId, AI_TRANSFER_VERSION,
  );
  if (request.method === "GET")
    return json({ providers: (await current.all()).results.map(row => row.provider) });
  if (request.method !== "POST" && request.method !== "DELETE")
    fail(405, "허용되지 않은 요청입니다.");
  const { provider, version, agreed } = await body(request, 1024);
  if (!["openai", "workers-ai", "gemini"].includes(provider))
    fail(400, "AI 제공업체를 확인해 주세요.");
  let change;
  if (request.method === "DELETE") {
    // Withdrawal remains available after a provider or policy change.
    change = stmt(env, "DELETE FROM ai_transfer_consents WHERE user_id=? AND provider=?", userId, provider);
  } else {
    if (version !== AI_TRANSFER_VERSION)
      fail(409, "국외 이전 안내가 바뀌었습니다. 새로고침 후 다시 확인해 주세요.");
    if (agreed !== true)
      fail(400, "국외 이전 동의 여부를 확인해 주세요.");
    if (provider === "openai" ? !homeAiEnabled(env) : provider !== practiceAiProvider(env))
      fail(409, "AI 제공업체가 바뀌었습니다. 새로고침 후 다시 확인해 주세요.");
    change = stmt(env,
      `INSERT INTO ai_transfer_consents(user_id,provider,version,accepted_at) VALUES(?,?,?,unixepoch())
       ON CONFLICT(user_id,provider) DO UPDATE SET version=excluded.version,accepted_at=excluded.accepted_at
       WHERE version<>excluded.version`,
      userId, provider, version,
    );
  }
  const [, result] = await env.DB.batch([change, current]);
  return json({ providers: result.results.map(row => row.provider) });
}

export async function requireAIConsent(env, userId, provider) {
  const accepted = await stmt(env,
    "SELECT 1 FROM ai_transfer_consents WHERE user_id=? AND provider=? AND version=?",
    userId, provider, AI_TRANSFER_VERSION,
  ).first();
  if (!accepted)
    fail(403, "이 AI 제공업체에 대한 개인정보 국외 이전 동의가 필요합니다. 횟수는 차감되지 않았습니다.");
}
