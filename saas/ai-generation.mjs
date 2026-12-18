import { AI_TRANSFER_VERSION } from "../shared/service-policy.mjs";
import { requireAIConsent } from "./ai-consent.mjs";
import { validAIRequestId } from "../shared/ai-recovery.mjs";
import { reserveProviderCalls } from "./beta-quota.mjs";
import { body, fail, json, sha256, PublicError } from "./common.mjs";
import { reserveAI, hasActiveReservation, completeAI, failAI } from "./credits.mjs";
import { validAIInput } from "./ai-policy.mjs";
import { makeRequest, makeNoteRequest } from "./ai-prompts.mjs";
import { AI_REQUEST_MAX_BYTES, MAX_CONVERSATION_TURNS, validAnswerText } from "../shared/ai-limits.mjs";
import { practiceAiProvider, homeAiEnabled } from "./features.mjs";
import { validConversationId } from "./record-validation.mjs";
import { homeAnswer, makeHomeAnswer } from "./home-ai.mjs";
import { workersAiAnswer } from "./practice-ai.mjs";

function makePayload(task, { question, context, history, instructions }) {
  switch (task) {
    case "study-filtered":
      return makeHomeAnswer(question, context);
    case "notes":
      return makeNoteRequest({ history, instructions });
    case "chat":
      return makeRequest({ context, question, history });
    default:
      fail(400, "AI 요청 형식을 확인해 주세요.");
  }
}

async function prepareGeneration(request, env, userId) {
  const practice = practiceAiProvider(env),
    homeReady = homeAiEnabled(env);
  if (!practice && !homeReady) fail(503, "AI 서비스를 준비 중입니다. 횟수는 차감되지 않습니다.");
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
  } = input;
  const home = task === "study-filtered";
  if (!(home ? homeReady : practice))
    fail(503, "AI 서비스를 준비 중입니다. 횟수는 차감되지 않습니다.");
  if (
    !validAIRequestId(requestId) ||
    !validConversationId(conversationId) ||
    !Number.isSafeInteger(epoch) ||
    epoch < 0 ||
    !Array.isArray(history) ||
    history.length > MAX_CONVERSATION_TURNS ||
    !validAIInput({ task, conversationId, question, context, history, instructions })
  )
    fail(400, "AI 요청 형식을 확인해 주세요.");
  // Derive the destination on the server. Reject old tabs and a provider
  // switch even if the user has consented to both destinations.
  const provider = home ? "openai" : practice;
  if (input.transferVersion !== AI_TRANSFER_VERSION || input.transferProvider !== provider)
    fail(403, "새로고침 후 AI 국외 이전 안내와 제공업체를 다시 확인해 주세요.");
  await requireAIConsent(env, userId, provider);
  const model = env.GEMINI_MODEL || "gemini-2.5-flash";
  if (!home && practice === "gemini" && !/^gemini-[a-zA-Z0-9._-]+$/.test(model))
    fail(503, "AI 모델 설정을 확인해 주세요.");
  let payload;
  try {
    payload = makePayload(task, { question, context, history, instructions });
  } catch (error) {
    if (error instanceof PublicError) throw error;
    fail(400, "질문·컨텍스트·노트 생성 요청을 확인해 주세요.");
  }
  const fingerprint = await sha256(JSON.stringify({ task, payload, conversationId, epoch }));
  return { requestId, fingerprint, conversationId, epoch, home, provider, model, payload };
}

async function requestAnswer(env, userId, { requestId, payload, home, provider, model }, signal) {
  async function reserveCalls(count) {
    if (!(await reserveProviderCalls(env, home ? "home" : "practice", count)))
      fail(503, "오늘의 서비스 전체 AI 한도에 도달했습니다. 한국 시간 오전 9시 이후 다시 시도해 주세요. 계정 횟수는 차감되지 않았습니다.");
    // Consent may have been withdrawn in another tab during admission.
    await requireAIConsent(env, userId, provider);
    signal.throwIfAborted();
  }
  if (home)
    return homeAnswer(env.OPENAI_API_KEY, payload, signal,
      async () => {
        if (!await hasActiveReservation(env, userId, requestId)) return false;
        await requireAIConsent(env, userId, provider);
        return true;
      }, reserveCalls);
  await reserveCalls(1);
  if (provider === "workers-ai") return workersAiAnswer(env.PRACTICE_AI, payload, signal);
  return geminiAnswer(env.GEMINI_API_KEY, model, payload, signal);
}

export async function generate(request, env, userId) {
  const generation = await prepareGeneration(request, env, userId);
  const earlyResponse = await reserveAI(env, userId, generation);
  if (earlyResponse) return earlyResponse;

  try {
    const signal = AbortSignal.any([request.signal, AbortSignal.timeout(90_000)]);
    signal.throwIfAborted();
    const text = await requestAnswer(env, userId, generation, signal);
    signal.throwIfAborted();
    return await completeAI(env, userId, generation.requestId, text);
  } catch (error) {
    const failed = await failAI(env, userId, generation.requestId);
    if (failed.status === 502 && error instanceof PublicError && [403, 413, 503].includes(error.status))
      return json({ error: error.message, terminal: true }, error.status);
    return failed;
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
  const result = await response.json(),
    candidate = result.candidates?.[0];
  const text = candidate?.content?.parts
    ?.filter((x) => !x.thought && typeof x.text === "string")
    .map((x) => x.text)
    .join("\n");
  if (candidate?.finishReason !== "STOP" || result.promptFeedback?.blockReason || !validAnswerText(text))
    throw new Error("incomplete");
  return text;
}
