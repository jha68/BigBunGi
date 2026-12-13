import { now, stmt, sha256, fail, json, body } from "./common.mjs";
import { practiceAiProvider, homeAiEnabled } from "./features.mjs";
import { AI_RECOVERY_SECONDS, storedAI, unavailableAI } from "./ai-responses.mjs";
import { validConversationId } from "./record-validation.mjs";
import { AI_GENERATION_RATE, MAX_PENDING, validAIInput } from "./ai-policy.mjs";
import { homeAnswer, makeHomeAnswer } from "./home-ai.mjs";
import { workersAiAnswer } from "./practice-ai.mjs";
import { AI_REQUEST_MAX_BYTES, MAX_CONVERSATION_TURNS } from "../shared/ai-limits.mjs";
import {
  makeRequest,
  makeNoteRequest,
  makeStudyRequest,
} from "../web/src/ai-prompts.js";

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
  const user = await stmt(
    env,
    "SELECT first_subscribed_at FROM users WHERE id=?",
    userId,
  ).first();
  return {
    monthly,
    permanent,
    total: monthly + permanent,
    permanentAdFree: !!paid,
    adFree:
      !!paid ||
      !!(subscription?.period_end > at && subscription.status !== "ended"),
    subscription,
    firstMonthPrice: paid && !user.first_subscribed_at ? 4900 : 6900,
  };
}

function slowDown(seconds) {
  return json({ error: "AI 요청이 많습니다. 잠시 후 다시 시도해 주세요." },
    429, { "Retry-After": String(seconds) });
}

export async function cancelAI(env, userId, id) {
  if (!/^[a-zA-Z0-9_-]{8,120}$/.test(id)) fail(400, "요청 ID를 확인해 주세요.");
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

export async function generate(request, env, userId) {
  const practice = practiceAiProvider(env), homeReady = homeAiEnabled(env);
  if (!practice && !homeReady)
    fail(503, "AI 서비스를 준비 중입니다. 횟수는 차감되지 않습니다.");
  const input = await body(request, AI_REQUEST_MAX_BYTES);
  const {
    requestId,
    conversationId,
    epoch,
    task = "chat",
    context,
    question,
    history = [],
    instructions = "",
  } = input || {};
  const home = task === "study-filtered";
  if (!(home ? homeReady : practice) || (task === "study" && practice !== "gemini"))
    fail(503, "AI 서비스를 준비 중입니다. 횟수는 차감되지 않습니다.");
  if (
    typeof requestId !== "string" || !/^[a-zA-Z0-9_-]{8,120}$/.test(requestId) ||
    !validConversationId(conversationId) || !Number.isSafeInteger(epoch) || epoch < 0 ||
    !Array.isArray(history) ||
    history.length > MAX_CONVERSATION_TURNS ||
    !validAIInput({ task, conversationId, question, context, history, instructions })
  )
    fail(400, "AI 요청 형식을 확인해 주세요.");
  const model = env.GEMINI_MODEL || "gemini-2.5-flash";
  if (!home && practice === "gemini" && !/^gemini-[a-zA-Z0-9._-]+$/.test(model))
    fail(503, "AI 모델 설정을 확인해 주세요.");
  let payload;
  try {
    payload =
      home ? makeHomeAnswer(question, context) : task === "notes"
        ? makeNoteRequest({ history, instructions })
        : task === "study"
          ? makeStudyRequest({ context, question, history })
          : makeRequest({ context, question, history });
  } catch (error) {
    if (error.status) throw error;
    fail(400, "질문·컨텍스트·노트 생성 요청을 확인해 주세요.");
  }
  const fingerprint = await sha256(JSON.stringify({ task, payload, conversationId, epoch }));
  const existing = await stmt(
    env,
    "SELECT * FROM ai_requests WHERE user_id=? AND id=?",
    userId,
    requestId,
  ).first();
  if (existing) {
    const recovered = await storedAI(env, userId, requestId);
    if (["deleted", "expired"].includes(recovered.status)) return json(unavailableAI(recovered), 410);
    if (existing.fingerprint !== fingerprint)
      fail(409, "같은 요청 ID의 내용이 달라졌습니다.");
    if (existing.status === "succeeded")
      return json({ ...recovered, replayed: true });
    if (existing.status === "pending" && existing.expires_at > now())
      return json({ error: "같은 요청을 처리 중입니다.", pending: true }, 409);
    return json(
      {
        error: "종료된 요청입니다. 새 요청으로 다시 시도해 주세요.",
        terminal: true,
      },
      409,
    );
  }
  // Replays above are free and remain available while generation is throttled.
  const limit = await env.AI_GENERATION_LIMITER.limit({ key: "generate:" + userId });
  if (!limit.success) return slowDown(AI_GENERATION_RATE.period);
  const at = now();
  const [reserved] = await env.DB.batch([stmt(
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
    at + 120,
    userId,
    at,
    at,
    userId,
    requestId,
    userId, at, MAX_PENDING,
    userId, conversationId, epoch,
  ), stmt(env, `INSERT OR IGNORE INTO ai_request_context(user_id,request_id,conversation_id,epoch,body_expires_at)
    SELECT ?,?,?,?,? WHERE EXISTS(SELECT 1 FROM ai_requests WHERE user_id=? AND id=? AND fingerprint=? AND status='pending')`,
    userId, requestId, conversationId, epoch, at + AI_RECOVERY_SECONDS, userId, requestId, fingerprint)]);
  if (!reserved.meta.changes) {
    const currentEpoch = (await stmt(env, "SELECT epoch FROM conversation_epochs WHERE user_id=? AND conversation_id=?", userId, conversationId).first())?.epoch || 0;
    if (currentEpoch !== epoch) return json({ error: "대화가 삭제되었습니다. 최신 대화를 불러온 뒤 새 질문을 작성해 주세요.", unavailable: "deleted", status: "deleted" }, 409);
    if (
      await stmt(
        env,
        "SELECT id FROM ai_requests WHERE user_id=? AND id=?",
        userId,
        requestId,
      ).first()
    )
      return json({ error: "같은 요청을 처리 중입니다.", pending: true }, 409);
    if (
      await stmt(
        env,
        "SELECT id FROM ai_cancellations WHERE user_id=? AND id=?",
        userId,
        requestId,
      ).first()
    )
      return json({ error: "취소된 요청입니다.", terminal: true }, 409);
    const pending = await stmt(env, "SELECT COUNT(*) AS n FROM ai_requests WHERE user_id=? AND status='pending' AND expires_at>?", userId, at).first();
    if (pending.n >= MAX_PENDING) return slowDown(5);
    return json(
      {
        error:
          "사용 가능한 AI 횟수가 없습니다. 이용권에서 잔여 횟수를 확인해 주세요.",
        terminal: true,
      },
      402,
    );
  }
  try {
    if (request.signal.aborted) throw new Error("aborted");
    const signal = AbortSignal.any([request.signal, AbortSignal.timeout(90000)]);
    const text = home
      ? await homeAnswer(env.OPENAI_API_KEY, payload, signal, async () => Boolean(await stmt(env,
          "SELECT 1 FROM ai_requests WHERE user_id=? AND id=? AND status='pending' AND expires_at>?",
          userId, requestId, now()).first()))
      : practice === "workers-ai"
        ? await workersAiAnswer(env.PRACTICE_AI, payload, signal)
        : await geminiAnswer(env.GEMINI_API_KEY, model, payload, signal);
    signal.throwIfAborted();
    const output = JSON.stringify({ text, truncated: false, requestId });
    const completed = await stmt(
      env,
      "UPDATE ai_requests SET status='succeeded',response=? WHERE user_id=? AND id=? AND status='pending' AND expires_at>?",
      output,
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
    return json(JSON.parse(output));
  } catch {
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
        error:
          "AI 응답이 완료되지 않았습니다. 횟수는 차감되지 않았습니다. 다시 시도해 주세요.",
        terminal: true,
      },
      502,
    );
  }
}

async function geminiAnswer(apiKey, model, payload, signal) {
  const response = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
      body: JSON.stringify(payload),
      signal,
    },
  );
  if (!response.ok) throw new Error("provider");
  const result = await response.json(), candidate = result.candidates?.[0];
  const text = candidate?.content?.parts
    ?.filter((x) => !x.thought && typeof x.text === "string")
    .map((x) => x.text).join("\n");
  if (candidate?.finishReason !== "STOP" || result.promptFeedback?.blockReason ||
      !text?.trim() || text.length > 60000) throw new Error("incomplete");
  return text;
}
