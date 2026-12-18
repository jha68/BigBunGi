// Explicit switches also keep retained Worker secrets inactive after redeployment.
export function practiceAiProvider(env) {
  if (env.AI_ENABLED !== "true") return null;
  const provider = env.AI_PROVIDER || "gemini";
  if (provider === "workers-ai" && typeof env.PRACTICE_AI?.run === "function") return provider;
  if (provider === "gemini" && env.GEMINI_API_KEY?.trim()) return provider;
  return null;
}

export function homeAiEnabled(env) {
  return env.HOME_AI_ENABLED === "true" && !!env.OPENAI_API_KEY?.trim();
}

export function features(env) {
  const provider = practiceAiProvider(env);
  return {
    ai: !!provider,
    payments: false, // Older clients still read this field.
    ...(homeAiEnabled(env) ? { homeAI: true } : {}),
    ...(provider === "workers-ai" ? { practiceAiProvider: provider } : {}),
  };
}
