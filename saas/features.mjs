import { validWebhookKey } from "./toss-webhook.mjs";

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

export function paymentsEnabled(env) {
  if (env.PAYMENTS_ENABLED !== "true") return false;
  const prefix = env.PAYMENTS_MODE === "test"
    ? "test_"
    : env.PAYMENTS_MODE === "live" && env.ENVIRONMENT === "production" &&
        env.LIVE_PAYMENTS_ENABLED === "true"
      ? "live_"
      : null;
  return !!prefix &&
    ["PAYMENT", "BILLING"].every((kind) =>
      validWebhookKey(env[`TOSS_${kind}_WEBHOOK_KEY`]) &&
      env[`TOSS_${kind}_CLIENT_KEY`]?.startsWith(prefix + "ck_") &&
      env[`TOSS_${kind}_SECRET_KEY`]?.startsWith(prefix + "sk_")) &&
    /^[a-f0-9]{64}$/.test(env.BILLING_ENCRYPTION_KEY || "");
}

export function features(env) {
  const provider = practiceAiProvider(env);
  return {
    ai: !!provider, payments: paymentsEnabled(env), ...(homeAiEnabled(env) ? { homeAI: true } : {}),
    ...(provider === "workers-ai" ? { practiceAiProvider: provider } : {}),
  };
}
