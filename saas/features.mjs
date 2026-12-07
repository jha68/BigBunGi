// Explicit switches also keep retained Worker secrets inactive after redeployment.
export function aiEnabled(env) {
  return env.AI_ENABLED === "true" && !!env.GEMINI_API_KEY?.trim();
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
      env[`TOSS_${kind}_CLIENT_KEY`]?.startsWith(prefix + "ck_") &&
      env[`TOSS_${kind}_SECRET_KEY`]?.startsWith(prefix + "sk_")) &&
    /^[a-f0-9]{64}$/.test(env.BILLING_ENCRYPTION_KEY || "");
}

export function features(env) {
  return { ai: aiEnabled(env), payments: paymentsEnabled(env), ...(homeAiEnabled(env) ? { homeAI: true } : {}) };
}
