import { validAnswerText } from "../shared/ai-limits.mjs";
export const PRACTICE_AI_MODEL = "@cf/google/gemma-4-26b-a4b-it";

export async function workersAiAnswer(binding, payload, signal) {
  const maxTokens = payload.generationConfig.maxOutputTokens;
  const messages = [
    { role: "system", content: payload.systemInstruction.parts.map(({ text }) => text).join("\n") },
    ...payload.contents.map(({ role, parts }) => ({
      role: role === "model" ? "assistant" : "user",
      content: parts.map(({ text }) => text).join("\n\n"),
    })),
  ];
  signal.throwIfAborted();
  let abort;
  const aborted = new Promise((_, reject) => {
    abort = () => reject(signal.reason);
    signal.addEventListener("abort", abort, { once: true });
  });
  try {
    const result = await Promise.race([aborted, binding.run(PRACTICE_AI_MODEL, {
      messages,
      max_completion_tokens: maxTokens,
      temperature: payload.generationConfig.temperature,
      chat_template_kwargs: { enable_thinking: false },
      store: false,
    })]);
    signal.throwIfAborted();
    const choice = result?.choices?.[0];
    const text = choice ? choice.message?.content : result?.response;
    const stop = choice?.finish_reason ?? result?.finish_reason;
    const generated = result?.usage?.completion_tokens;
    // Native text results use token usage in place of a completion finish reason.
    const complete = stop === "stop" || (!choice && stop == null &&
      Number.isSafeInteger(generated) && generated > 0 && generated < maxTokens);
    if (!complete || !validAnswerText(text))
      throw new Error("Workers AI response did not complete.");
    return text.trim();
  } finally {
    signal.removeEventListener("abort", abort);
  }
}
