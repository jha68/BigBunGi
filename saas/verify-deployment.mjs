import { createHash } from "node:crypto";
import { setTimeout as pause } from "node:timers/promises";

// A successful upload can precede availability at Cloudflare's public edge.
// Recheck the complete contract; never turn a failed HTTP/hash check into success.
export async function verifyDeployment(config, manifest, {
  fetcher = fetch,
  wait = pause,
  attempts = 12,
  delayMs = 5000,
  log = console.log,
} = {}) {
  const origin = config.vars.APP_ORIGIN;
  async function get(route, timeout = 15000) {
    const url = origin + route;
    let response;
    try {
      response = await fetcher(url, {
        redirect: "manual",
        cache: "no-store",
        signal: AbortSignal.timeout(timeout),
      });
    } catch (error) {
      throw new Error(`GET ${url}: ${error.cause?.code || error.name || "network error"}`);
    }
    if (response.status !== 200) {
      const ray = response.headers.get("cf-ray");
      await response.body?.cancel();
      throw new Error(`GET ${url}: HTTP ${response.status}${ray ? " (CF-Ray " + ray + ")" : ""}`);
    }
    return response;
  }
  async function json(route) {
    const response = await get(route);
    try {
      return await response.json();
    } catch {
      throw new Error(`GET ${origin + route}: invalid JSON response`);
    }
  }
  let failure;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      await (await get("/")).arrayBuffer();
      const health = await json("/api/health");
      if (!health.ok || health.environment !== config.vars.ENVIRONMENT ||
          health.payments !== config.vars.PAYMENTS_MODE ||
          health.features?.ai !== (config.vars.AI_ENABLED === "true") ||
          health.features?.practiceAiProvider !== (config.ai ? "workers-ai" : undefined) ||
          !!health.features?.homeAI !== (config.vars.HOME_AI_ENABLED === "true") ||
          health.features?.payments !== (config.vars.PAYMENTS_ENABLED === "true"))
        throw new Error(`GET ${origin}/api/health: deployed feature settings do not match`);
      if ((await json("/edition.json")).edition !== "saas")
        throw new Error(`GET ${origin}/edition.json: expected the SaaS edition`);
      const catalog = await json("/content/catalog.json");
      if (!Array.isArray(catalog) || catalog.length !== 50)
        throw new Error(`GET ${origin}/content/catalog.json: expected 50 problems`);
      const exams = await json("/content/mock-exams/index.json");
      if (!Array.isArray(exams) || exams.length !== 11)
        throw new Error(`GET ${origin}/content/mock-exams/index.json: expected 11 mock exams`);
      for (const [route, asset] of Object.entries(manifest)) {
        const bytes = Buffer.from(await (await get(route, 30000)).arrayBuffer());
        if (bytes.length !== asset.size ||
            createHash("sha256").update(bytes).digest("hex") !== asset.sha256)
          throw new Error(`GET ${origin + route}: R2 size/SHA-256 mismatch`);
      }
      log("HTTPS, SaaS settings, 50 problems, 11 mock exams and R2 hashes verified: " + origin);
      return;
    } catch (error) {
      failure = error;
      log(`HTTPS verification ${attempt}/${attempts}: ${error.message}`);
      if (attempt < attempts) await wait(delayMs);
    }
  }
  throw new Error(`Deployed HTTPS verification failed after ${attempts} attempts: ${failure?.message}`);
}
