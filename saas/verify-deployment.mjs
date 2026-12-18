import { createHash } from "node:crypto";
import { setTimeout as pause } from "node:timers/promises";
import { appHeaders } from "./app-headers.mjs";

// A successful upload can precede availability at Cloudflare's public edge.
async function verifyHTTPS(origin, check, {
  fetcher = fetch, wait = pause, attempts = 12, delayMs = 5000, log = console.log,
} = {}) {
  async function get(route, { status = 200, timeout = 15000 } = {}) {
    const url = origin + route;
    let response;
    try {
      response = await fetcher(url, {
        redirect: "manual", cache: "no-store", signal: AbortSignal.timeout(timeout),
      });
    } catch (error) {
      throw new Error(`GET ${url}: ${error.cause?.code || error.name || "network error"}`);
    }
    if (response.status !== status) {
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
      log(await check(get, json) + ": " + origin);
      return;
    } catch (error) {
      failure = error;
      log(`HTTPS verification ${attempt}/${attempts}: ${error.message}`);
      if (attempt < attempts) await wait(delayMs);
    }
  }
  throw new Error(`Deployed HTTPS verification failed after ${attempts} attempts: ${failure?.message}`);
}

export function verifyRunner(origin, appOrigin, manifest, options) {
  return verifyHTTPS(origin, async get => {
    const frame = await get("/frame");
    const framePolicy = frame.headers.get("Content-Security-Policy")?.split(";").map(s => s.trim()) || [];
    if (!framePolicy.includes("frame-ancestors " + appOrigin) || !framePolicy.includes("connect-src 'none'") ||
        !framePolicy.includes("script-src 'self'") || !framePolicy.includes("worker-src 'self'") ||
        !(await frame.text()).includes(`data-app-origin="${appOrigin}"`))
      throw new Error("Python frame origin or policy does not match the app");
    const script = await get("/python-worker.js");
    const workerPolicy = script.headers.get("Content-Security-Policy")?.split(";").map(s => s.trim()) || [];
    if (!workerPolicy.includes("default-src 'none'") || !workerPolicy.includes("connect-src 'self'") ||
        !workerPolicy.includes("script-src 'self' 'wasm-unsafe-eval'") ||
        !workerPolicy.includes("worker-src 'none'") || !script.headers.get("Content-Type")?.includes("javascript"))
      throw new Error("Python worker policy or content type is missing");
    await script.arrayBuffer();
    await (await get("/frame.js")).arrayBuffer();
    await (await get("/api/health", { status: 404 })).arrayBuffer();
    for (const [route, asset] of Object.entries(manifest)) {
      const bytes = Buffer.from(await (await get(route, { timeout: 30000 })).arrayBuffer());
      if (bytes.length !== asset.size || createHash("sha256").update(bytes).digest("hex") !== asset.sha256)
        throw new Error(`GET ${origin + route}: R2 size/SHA-256 mismatch`);
    }
    return "Python origin, policies and R2 hashes verified";
  }, options);
}

export function verifyDeployment(config, runnerOrigin, options = {}) {
  const origin = config.vars.APP_ORIGIN;
  return verifyHTTPS(origin, async (get, json) => {
    const app = await get("/");
    const html = await app.text();
    const expected = appHeaders(html, runnerOrigin);
    for (const [name, value] of Object.entries(expected)) {
      if (name !== "Cache-Control" && app.headers.get(name) !== value)
        throw new Error(`Application security header missing or incorrect: ${name}`);
    }
    if (options.entry) {
      if (!html.includes(`src="${options.entry}"`))
        throw new Error("Waiting for the new app HTML");
      const bytes = Buffer.from(await (await get(options.entry)).arrayBuffer());
      if (createHash("sha256").update(bytes).digest("hex") !== options.entryHash)
        throw new Error("App entry script SHA-256 mismatch");
    }
    const health = await json("/api/health");
    if (!health.ok || health.edition !== "beta" || health.environment !== config.vars.ENVIRONMENT ||
        health.payments !== "disabled" ||
        health.features?.ai !== (config.vars.AI_ENABLED === "true") ||
        health.features?.practiceAiProvider !== (config.ai ? "workers-ai" : undefined) ||
        !!health.features?.homeAI !== (config.vars.HOME_AI_ENABLED === "true") ||
        health.features?.payments !== false)
      throw new Error(`GET ${origin}/api/health: deployed feature settings do not match`);
    await (await get("/api/billing/orders", { status: 404 })).arrayBuffer();
    if ((await json("/edition.json")).edition !== "saas")
      throw new Error(`GET ${origin}/edition.json: expected the SaaS edition`);
    if ((await json("/python-runner.json")).origin !== runnerOrigin)
      throw new Error(`GET ${origin}/python-runner.json: unexpected Python origin`);
    await (await get("/python-worker.js", { status: 410 })).arrayBuffer();
    const catalog = await json("/content/catalog.json");
    if (!Array.isArray(catalog) || catalog.length !== 50)
      throw new Error(`GET ${origin}/content/catalog.json: expected 50 problems`);
    const exams = await json("/content/mock-exams/index.json");
    if (!Array.isArray(exams) || exams.length !== 11)
      throw new Error(`GET ${origin}/content/mock-exams/index.json: expected 11 mock exams`);
    return "HTTPS, SaaS settings, Python isolation, 50 problems and 11 mock exams verified";
  }, options);
}
