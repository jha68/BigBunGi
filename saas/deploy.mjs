import { readFile, writeFile, rm } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";
import { verifyDeployment, verifyRunner } from "./verify-deployment.mjs";
import { configureRunnerAssets } from "./build.mjs";
import { RECORD_RATE, BULK_RECORD_RATE } from "./record-policy.mjs";
import { GOOGLE_LOGIN_RATE } from "./login-rate-limit.mjs";
import { AI_GENERATION_RATE } from "./ai-policy.mjs";
import { ensureLoginWaf } from "./login-waf.mjs";
import { assertServiceContact } from "../shared/service-policy.mjs";
import { HOME_AI_RATE, verifyHomeAI } from "./home-ai.mjs";
import { validWebhookKey } from "./toss-webhook.mjs";
import { verifyPracticeAI } from "./verify-practice-ai.mjs";
const root = fileURLToPath(new URL(".", import.meta.url));
function enabled(vars, name) {
  const value = vars[name] || "false";
  if (!["true", "false"].includes(value))
    throw new Error(name + " must be true or false.");
  return value === "true";
}

function configuredAiProvider(vars) {
  const provider = vars.SAAS_AI_PROVIDER || "gemini";
  if (!["gemini", "workers-ai"].includes(provider)) throw new Error("SAAS_AI_PROVIDER must be gemini or workers-ai.");
  return provider;
}

export function deploymentSecrets(vars) {
  const names = ["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET"];
  if (enabled(vars, "SAAS_AI_ENABLED") && configuredAiProvider(vars) === "gemini") names.push("GEMINI_API_KEY");
  if (enabled(vars, "SAAS_HOME_AI_ENABLED")) names.push("OPENAI_API_KEY");
  if (enabled(vars, "SAAS_PAYMENTS_ENABLED"))
    names.push(
      "TOSS_PAYMENT_CLIENT_KEY", "TOSS_PAYMENT_SECRET_KEY",
      "TOSS_BILLING_CLIENT_KEY", "TOSS_BILLING_SECRET_KEY",
      "TOSS_PAYMENT_WEBHOOK_KEY", "TOSS_BILLING_WEBHOOK_KEY", "BILLING_ENCRYPTION_KEY",
    );
  const secrets = Object.fromEntries(names.map((name) => {
    if (!vars[name]?.trim()) throw new Error("Missing Worker secret: " + name);
    return [name, vars[name]];
  }));
  for (const name of names.filter((x) => x.startsWith("TOSS_"))) {
    if (name.endsWith("_WEBHOOK_KEY")) {
      if (!validWebhookKey(secrets[name])) throw new Error(name + " must be the 64-character Toss security key.");
      continue;
    }
    const prefix = name.endsWith("CLIENT_KEY") ? "test_ck_" : "test_sk_";
    if (!secrets[name].startsWith(prefix))
      throw new Error("Only Toss test API individual integration keys are accepted: " + name);
  }
  if (enabled(vars, "SAAS_PAYMENTS_ENABLED") &&
      !/^[a-f0-9]{64}$/.test(secrets.BILLING_ENCRYPTION_KEY))
    throw new Error("BILLING_ENCRYPTION_KEY must be 32 random bytes as hex. Preserve it across deployments.");
  return secrets;
}

export function deploymentConfig(environment, vars) {
  if (!["staging", "production"].includes(environment))
    throw new Error("Choose staging or production.");
  if (environment === "production" && vars.SAAS_RELEASE_APPROVED !== "true")
    throw new Error(
      "Production is a release step. Set SAAS_RELEASE_APPROVED only after staging acceptance.",
    );
  for (const name of [
    "CLOUDFLARE_ACCOUNT_ID",
    "CLOUDFLARE_API_TOKEN",
    "SAAS_D1_ID",
    "SAAS_APP_ORIGIN",
  ])
    if (!vars[name]) throw new Error("Missing " + name);
  if (
    !/^[a-f0-9-]{36}$/.test(vars.SAAS_D1_ID) ||
    /^0+-0+-0+-0+-0+$/.test(vars.SAAS_D1_ID)
  )
    throw new Error("Set a dedicated SaaS D1 database ID.");
  const origin = new URL(vars.SAAS_APP_ORIGIN);
  if (origin.protocol !== "https:" || origin.origin !== vars.SAAS_APP_ORIGIN)
    throw new Error("SAAS_APP_ORIGIN must be an HTTPS origin without a path.");
  if (environment === "production" && origin.origin !== "https://bigbungi.com")
    throw new Error("Production must use https://bigbungi.com.");
  if (environment === "staging" && origin.hostname === "bigbungi.com")
    throw new Error("Staging must use a separate hostname.");
  const name = "bigbungi-saas-" + environment;
  const practiceEnabled = enabled(vars, "SAAS_AI_ENABLED"), practiceProvider = configuredAiProvider(vars);
  return {
    name,
    main: "worker.mjs",
    compatibility_date: "2026-07-01",
    account_id: vars.CLOUDFLARE_ACCOUNT_ID,
    workers_dev: environment === "staging",
    preview_urls: false,
    ...(practiceEnabled && practiceProvider === "workers-ai" ? { ai: { binding: "PRACTICE_AI" } } : {}),
    ratelimits: [
      {
        name: "GOOGLE_LOGIN_LIMITER",
        namespace_id: environment === "production" ? "1652078102" : "1652078101",
        simple: GOOGLE_LOGIN_RATE,
      },
      {
        name: "HOME_AI_LIMITER",
        namespace_id: environment === "production" ? "1652078104" : "1652078103",
        simple: HOME_AI_RATE,
      },
      {
        name: "AI_GENERATION_LIMITER",
        namespace_id: environment === "production" ? "1652078106" : "1652078105",
        simple: AI_GENERATION_RATE,
      },
      {
        name: "RECORD_LIMITER",
        namespace_id: environment === "production" ? "1652078108" : "1652078107",
        simple: RECORD_RATE,
      },
      {
        name: "BULK_RECORD_LIMITER",
        namespace_id: environment === "production" ? "1652078110" : "1652078109",
        simple: BULK_RECORD_RATE,
      },
    ],
    ...(environment === "production"
      ? { routes: [{ pattern: "bigbungi.com", custom_domain: true }] }
      : {}),
    assets: {
      directory: "dist/assets",
      binding: "ASSETS",
      not_found_handling: "single-page-application",
      run_worker_first: ["/api", "/api/*", "/python-worker.js", "/pyodide/*"],
    },
    vars: {
      ENVIRONMENT: environment,
      APP_ORIGIN: origin.origin,
      AI_ENABLED: String(practiceEnabled),
      AI_PROVIDER: practiceProvider,
      HOME_AI_ENABLED: String(enabled(vars, "SAAS_HOME_AI_ENABLED")),
      PAYMENTS_ENABLED: String(enabled(vars, "SAAS_PAYMENTS_ENABLED")),
      PAYMENTS_MODE: enabled(vars, "SAAS_PAYMENTS_ENABLED") ? "test" : "disabled",
      LIVE_PAYMENTS_ENABLED: "false",
      GEMINI_MODEL: vars.GEMINI_MODEL || "gemini-2.5-flash",
    },
    d1_databases: [
      {
        binding: "DB",
        database_name: name,
        database_id: vars.SAAS_D1_ID,
        migrations_dir: "migrations",
      },
    ],
    triggers: { crons: ["*/15 * * * *"] },
  };
}
export function runnerDeployment(app, subdomain, manifest = {}) {
  if (typeof subdomain !== "string" || !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(subdomain))
    throw new Error("Invalid Cloudflare workers.dev account subdomain.");
  const name = "bigbungi-python-" + app.vars.ENVIRONMENT;
  const origin = `https://${name}.${subdomain}.workers.dev`;
  if (origin === app.vars.APP_ORIGIN) throw new Error("The Python runner needs a separate origin.");
  return { origin, config: {
    name, main: "runner/worker.mjs", compatibility_date: app.compatibility_date,
    account_id: app.account_id, workers_dev: true, preview_urls: false,
    assets: { directory: "dist/runner", binding: "ASSETS", run_worker_first: ["/api", "/api/*", ...Object.keys(manifest)], not_found_handling: "none" },
    vars: { APP_ORIGIN: app.vars.APP_ORIGIN },
    r2_buckets: [{ binding: "PYODIDE_R2", bucket_name: app.name + "-runtime" }],
  } };
}
async function workersSubdomain(vars) {
  const url = `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(vars.CLOUDFLARE_ACCOUNT_ID)}/workers/subdomain`;
  const response = await fetch(url, { headers: { Authorization: "Bearer " + vars.CLOUDFLARE_API_TOKEN },
    redirect: "error", signal: AbortSignal.timeout(15000) });
  if (!response.ok) throw new Error(`Cannot read the account workers.dev subdomain (HTTP ${response.status}).`);
  return (await response.json()).result?.subdomain;
}
function wrangler(args, input) {
  const result = spawnSync(resolve(root, "node_modules/.bin/wrangler"), args, {
    cwd: root,
    env: process.env,
    encoding: "utf8",
    input,
    stdio: input === undefined ? "inherit" : ["pipe", "inherit", "inherit"],
  });
  if (result.status !== 0)
    throw new Error("Wrangler command failed: " + args.slice(0, 2).join(" "));
}
// On a routine production release, inherit the existing Worker binding. Only verified
// candidates are ever placed in the secret bulk upload, including on first activation.
export async function prepareReleaseSecrets(config, vars, { fetcher = fetch, verify = verifyHomeAI } = {}) {
  let uploadHomeKey = config.vars.HOME_AI_ENABLED === "true";
  if (uploadHomeKey && config.vars.ENVIRONMENT === "production" && vars.SAAS_HOME_AI_KEY_MODE === "reuse-active") {
    const response = await fetcher(config.vars.APP_ORIGIN + "/api/health", {
      cache: "no-store", redirect: "error", signal: AbortSignal.timeout(15000),
    });
    if (!response.ok && response.status !== 404)
      throw new Error(`Cannot check the current production Home AI configuration (HTTP ${response.status}).`);
    const health = response.ok ? await response.json() : null;
    if (response.ok && (health?.ok !== true || health.environment !== "production" || !health.features))
      throw new Error("Cannot verify the current production Home AI configuration.");
    if (health?.features.homeAI === true) {
      config.secrets = { required: ["OPENAI_API_KEY"] };
      uploadHomeKey = false;
      console.log("Home AI will inherit the active production Worker secret.");
    } else if (!vars.OPENAI_API_KEY?.trim()) {
      config.vars.HOME_AI_ENABLED = "false";
      uploadHomeKey = false;
      console.warn("::warning title=Home AI::No active or configured key. Home AI will remain disabled.");
    }
  }
  const secrets = deploymentSecrets({ ...vars, SAAS_HOME_AI_ENABLED: String(uploadHomeKey) });
  if (secrets.OPENAI_API_KEY) {
    await verify(secrets.OPENAI_API_KEY);
    console.log("GPT-6 Luna Decisions and Responses verified with a synthetic question.");
  }
  return secrets;
}
async function deploy(environment) {
  if (environment === "production") assertServiceContact();
  const manifest = JSON.parse(
    await readFile(resolve(root, "generated/r2-manifest.json")),
  );
  const config = deploymentConfig(environment, process.env),
    path = resolve(root, ".deploy-" + environment + ".json");
  const runner = runnerDeployment(config, await workersSubdomain(process.env), manifest);
  const runnerPath = resolve(root, ".deploy-python-" + environment + ".json");
  const secrets = await prepareReleaseSecrets(config, process.env);
  await writeFile(path, JSON.stringify(config, null, 2));
  try {
    await configureRunnerAssets(resolve(root, "dist"), config.vars.APP_ORIGIN, runner.origin, config.vars.PAYMENTS_ENABLED === "true");
    await writeFile(runnerPath, JSON.stringify(runner.config, null, 2));
    for (const asset of Object.values(manifest)) {
      const file = resolve(root, "dist/r2", asset.key),
        bytes = await readFile(file);
      if (
        bytes.length !== asset.size ||
        createHash("sha256").update(bytes).digest("hex") !== asset.sha256
      )
        throw new Error("R2 asset integrity check failed.");
      wrangler([
        "r2",
        "object",
        "put",
        runner.config.r2_buckets[0].bucket_name + "/" + asset.key,
        "--file",
        file,
        "--remote",
        "--content-type",
        "application/octet-stream",
        "--cache-control",
        "public, max-age=31536000, immutable",
        "--config",
        runnerPath,
      ]);
    }
    wrangler(["deploy", "--config", runnerPath]);
    await verifyRunner(runner.origin, config.vars.APP_ORIGIN, manifest);
    wrangler(["d1", "migrations", "apply", "DB", "--remote", "--config", path]);
    // Upload secrets before exposing this version. Wrangler creates a draft Worker if necessary.
    wrangler(["secret", "bulk", "--config", path], JSON.stringify(secrets));
    wrangler(["deploy", "--config", path]);
    await verifyDeployment(config, runner.origin, {
      // A newly attached domain also needs DNS and its managed certificate.
      attempts: environment === "production" ? 36 : 12,
    });
    if (config.ai) {
      await verifyPracticeAI(config.vars.APP_ORIGIN, (sql) =>
        wrangler(["d1", "execute", "DB", "--remote", "--config", path, "--command", sql]));
      console.log("Workers AI problem questions, notes and successful credit debits verified.");
    }
    if (environment === "production") {
      try {
        await ensureLoginWaf(process.env);
        console.log("Google login WAF rule verified on bigbungi.com.");
      } catch (error) {
        console.warn(`::warning title=Google login WAF::${error.message} The Worker login rate limit is active.`);
      }
    }
  } finally {
    await rm(path, { force: true });
    await rm(runnerPath, { force: true });
  }
}
if (process.argv[1] === fileURLToPath(import.meta.url))
  deploy(process.argv[2]).catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
