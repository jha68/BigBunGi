import { test } from "node:test";
import assert from "node:assert/strict";
import {
  mkdtemp,
  mkdir,
  writeFile,
  readFile,
  stat,
  rm,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { configureRunnerAssets, splitAssets } from "../build.mjs";
import { appHeaders } from "../app-headers.mjs";
import { deploymentConfig, deploymentSecrets, prepareReleaseSecrets, runnerDeployment } from "../deploy.mjs";
const theme = "\n  document.documentElement.dataset.theme = 'bright';\n";
const html = `<script id="theme-init">${theme}</script>`;

test("the account page permits only the theme bootstrap, local resources and the configured Python frame", () => {
  const runner = "https://bigbungi-python-production.example.workers.dev";
  const hash = createHash("sha256").update(theme).digest("base64");
  const headers = appHeaders(html.replaceAll("\n", "\r\n"), runner);
  const policy = headers["Content-Security-Policy"].split("; ");
  for (const rule of [
    "default-src 'none'", "base-uri 'none'", "object-src 'none'", "frame-ancestors 'none'",
    "worker-src 'none'", "frame-src " + runner, "connect-src 'self'", "form-action 'self'",
    `script-src 'self' 'sha256-${hash}'`, "script-src-attr 'none'",
    "style-src 'self' 'unsafe-inline'", "font-src 'self' data:", "img-src 'self' data:",
  ]) assert.ok(policy.includes(rule), rule);
  assert.equal(headers["X-Frame-Options"], "DENY");
  assert.equal(headers["X-Content-Type-Options"], "nosniff");
  assert.equal(headers["Referrer-Policy"], "same-origin");
  assert.match(headers["Permissions-Policy"], /camera=\(\), microphone=\(\), geolocation=\(\)/);
  assert.doesNotMatch(headers["Content-Security-Policy"], /tosspayments/);
  assert.throws(() => appHeaders("<script>example()</script>", runner), /theme initialization/);
  assert.throws(() => appHeaders(html, runner + "/path"), /runner origin/);
});

test("only the runner serves Pyodide assets and preserves public paths and hashes", async () => {
  const temp = await mkdtemp(join(tmpdir(), "bigbungi-assets-"));
  try {
    const source = join(temp, "source"),
      target = join(temp, "target"),
      generated = join(temp, "generated");
    await mkdir(join(source, "pyodide/0.27.7"), { recursive: true });
    await writeFile(join(source, "index.html"), html);
    await writeFile(join(source, "pyodide/0.27.7/pyodide.js"), "static loader");
    await writeFile(join(source, "python-worker.js"), "worker");
    await writeFile(
      join(source, "edition.json"),
      JSON.stringify({ edition: "unexpected" }),
    );
    await assert.rejects(
      splitAssets(source, target, generated),
      /Build the BigBunGi web app/,
    );
    await writeFile(
      join(source, "edition.json"),
      JSON.stringify({ edition: "saas" }),
    );
    const bytes = Buffer.alloc(25 * 1024 * 1024 + 1, 42),
      sha256 = createHash("sha256").update(bytes).digest("hex");
    await writeFile(join(source, "pyodide/0.27.7/large.whl"), bytes);
    await writeFile(
      join(source, "pyodide/0.27.7/manifest.json"),
      JSON.stringify({ files: [{ name: "large.whl", sha256 }] }),
    );
    const manifest = await splitAssets(source, target, generated),
      asset = manifest["/pyodide/0.27.7/large.whl"];
    assert.equal(asset.sha256, sha256);
    assert.equal(asset.size, bytes.length);
    assert.equal(
      await readFile(join(target, "runner/pyodide/0.27.7/pyodide.js"), "utf8"),
      "static loader",
    );
    assert.equal(
      (await stat(join(source, "pyodide/0.27.7/large.whl"))).size,
      bytes.length,
    );
    assert.equal(
      (await readFile(join(target, "r2", asset.key))).length,
      bytes.length,
    );
    await assert.rejects(stat(join(target, "runner/pyodide/0.27.7/large.whl")));
    await assert.rejects(stat(join(target, "assets/pyodide")));
    await assert.rejects(stat(join(target, "assets/python-worker.js")));
    assert.equal(await readFile(join(target, "runner/python-worker.js"), "utf8"), "worker");
    await assert.rejects(stat(join(target, "runner/edition.json")));
    const local = await readFile(join(target, "assets/_headers"), "utf8");
    assert.match(local, /Cache-Control: public, max-age=0, must-revalidate, no-transform/);
    assert.match(local, /frame-src http:\/\/localhost:3001;/);
    assert.doesNotMatch(local, /tosspayments/);
    const runner = "https://bigbungi-python-staging.example.workers.dev";
    await configureRunnerAssets(target, "https://staging.example", runner, true);
    const paid = await readFile(join(target, "assets/_headers"), "utf8");
    assert.ok(paid.includes("frame-src " + runner + " https://*.tosspayments.com;"));
    assert.ok(paid.includes(" https://js.tosspayments.com;"));
    assert.ok(paid.includes("connect-src 'self' https://*.tosspayments.com;"));
    assert.doesNotMatch(paid, /localhost/);
    await assert.rejects(stat(join(source, "_headers")));
    await writeFile(
      join(source, "pyodide/0.27.7/manifest.json"),
      JSON.stringify({ files: [{ name: "large.whl", sha256: "wrong" }] }),
    );
    await assert.rejects(splitAssets(source, target, generated), /Unverified/);
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
});
test("deployment keeps resources separate and only connects the approved production domain", () => {
  const vars = {
    CLOUDFLARE_ACCOUNT_ID: "test-account",
    CLOUDFLARE_API_TOKEN: "test-token",
    SAAS_D1_ID: "11111111-1111-1111-1111-111111111111",
    SAAS_APP_ORIGIN: "https://bigbungi-saas-staging.example.workers.dev",
  };
  const config = deploymentConfig("staging", vars);
  assert.equal(config.vars.PAYMENTS_MODE, "disabled");
  assert.equal(config.vars.AI_ENABLED, "false");
  assert.equal(config.vars.PAYMENTS_ENABLED, "false");
  const paid = deploymentConfig("staging", { ...vars, SAAS_PAYMENTS_ENABLED: "true" });
  assert.equal(paid.vars.PAYMENTS_MODE, "test");
  assert.equal(paid.vars.AI_ENABLED, "false");
  assert.equal(config.vars.LIVE_PAYMENTS_ENABLED, "false");
  assert.equal(config.preview_urls, false);
  assert.equal(config.routes, undefined);
  assert.equal(config.d1_databases[0].database_name, "bigbungi-saas-staging");
  assert.throws(
    () =>
      deploymentConfig("staging", {
        ...vars,
        SAAS_APP_ORIGIN: "https://bigbungi.com",
      }),
    /separate hostname/,
  );
  assert.throws(() => deploymentConfig("production", vars), /release step/);
  const productionVars = {
    ...vars, SAAS_RELEASE_APPROVED: "true", SAAS_APP_ORIGIN: "https://bigbungi.com",
  };
  const production = deploymentConfig("production", productionVars);
  assert.deepEqual(production.assets.run_worker_first, ["/api", "/api/*", "/python-worker.js", "/pyodide/*"]);
  assert.deepEqual(production.routes, [{ pattern: "bigbungi.com", custom_domain: true }]);
  assert.equal(production.workers_dev, false);
  assert.equal(production.preview_urls, false);
  assert.equal(production.vars.PAYMENTS_MODE, "disabled");
  assert.equal(production.vars.LIVE_PAYMENTS_ENABLED, "false");
  assert.equal(production.d1_databases[0].database_name, "bigbungi-saas-production");
  assert.equal(production.r2_buckets, undefined);
  const wheelPath = "/pyodide/0.27.7/package.whl";
  const runner = runnerDeployment(production, "example", { [wheelPath]: {} });
  assert.equal(runner.origin, "https://bigbungi-python-production.example.workers.dev");
  assert.deepEqual(runner.config.vars, { APP_ORIGIN: productionVars.SAAS_APP_ORIGIN });
  assert.deepEqual(runner.config.assets.run_worker_first, ["/api", "/api/*", wheelPath]);
  assert.equal(runner.config.d1_databases, undefined);
  assert.equal(runner.config.secrets, undefined);
  assert.equal(runner.config.ai, undefined);
  assert.equal(runner.config.r2_buckets[0].bucket_name, "bigbungi-saas-production-runtime");
  assert.throws(() => runnerDeployment(production, "example.net/path"), /subdomain/);
  const withPractice = deploymentConfig("production", { ...productionVars, SAAS_AI_ENABLED: "true", SAAS_AI_PROVIDER: "workers-ai" });
  assert.deepEqual(withPractice.ai, { binding: "PRACTICE_AI" });
  assert.equal(withPractice.vars.AI_PROVIDER, "workers-ai");
  assert.equal(production.ai, undefined);
  assert.throws(() => deploymentConfig("production", {
    ...productionVars, SAAS_APP_ORIGIN: vars.SAAS_APP_ORIGIN,
  }), /Production must use/);
  assert.throws(
    () => deploymentConfig("staging", {}),
    /Missing CLOUDFLARE_ACCOUNT_ID/,
  );
});

test("basic staging requires only Google secrets; optional providers must be explicitly enabled and complete", () => {
  const google = { GOOGLE_CLIENT_ID: "google-client", GOOGLE_CLIENT_SECRET: "google-secret" };
  assert.deepEqual(deploymentSecrets(google), google);
  const configured = {
    ...google,
    GEMINI_API_KEY: "gemini-secret",
    TOSS_PAYMENT_CLIENT_KEY: "test_ck_payment", TOSS_PAYMENT_SECRET_KEY: "test_sk_payment",
    TOSS_BILLING_CLIENT_KEY: "test_ck_billing", TOSS_BILLING_SECRET_KEY: "test_sk_billing",
    TOSS_PAYMENT_WEBHOOK_KEY: "b".repeat(64), TOSS_BILLING_WEBHOOK_KEY: "c".repeat(64),
    BILLING_ENCRYPTION_KEY: "a".repeat(64),
  };
  // Existing environment secrets must not silently turn services on.
  assert.deepEqual(deploymentSecrets(configured), google);
  assert.deepEqual(deploymentSecrets({ ...configured, SAAS_AI_ENABLED: "true" }),
    { ...google, GEMINI_API_KEY: configured.GEMINI_API_KEY });
  const all = { ...configured, SAAS_AI_ENABLED: "true", SAAS_PAYMENTS_ENABLED: "true" };
  assert.deepEqual(deploymentSecrets(all), configured);
  assert.equal(deploymentSecrets({ ...configured, SAAS_PAYMENTS_ENABLED: "true" }).GEMINI_API_KEY, undefined);
  for (const key of Object.keys(configured))
    assert.throws(() => deploymentSecrets({ ...all, [key]: "" }), new RegExp(key));
  for (const [key, value] of [
    ["TOSS_PAYMENT_CLIENT_KEY", "live_ck_no"],
    ["TOSS_BILLING_SECRET_KEY", "live_sk_no"],
    ["TOSS_PAYMENT_CLIENT_KEY", "test_gck_widget"],
    ["TOSS_PAYMENT_WEBHOOK_KEY", "short"],
    ["TOSS_BILLING_WEBHOOK_KEY", "x".repeat(64)],
    ["BILLING_ENCRYPTION_KEY", "short"],
  ]) assert.throws(() => deploymentSecrets({ ...all, [key]: value }), new RegExp(key));
  const home = { ...google, OPENAI_API_KEY: "server-only-openai" };
  assert.deepEqual(deploymentSecrets(home), google);
  assert.deepEqual(deploymentSecrets({ ...home, SAAS_HOME_AI_ENABLED: "true" }), home);
  assert.throws(() => deploymentSecrets({ ...google, SAAS_HOME_AI_ENABLED: "true" }), /OPENAI_API_KEY/);
  assert.deepEqual(deploymentSecrets({ ...home, SAAS_AI_ENABLED: "true", SAAS_AI_PROVIDER: "workers-ai" }), google);
  for (const flag of ["SAAS_AI_ENABLED", "SAAS_HOME_AI_ENABLED", "SAAS_PAYMENTS_ENABLED"])
    assert.throws(() => deploymentSecrets({ ...google, [flag]: "yes" }), /true or false/);
});

test("routine releases keep the live Home AI binding and do not upload a candidate key", async () => {
  const config = { vars: { ENVIRONMENT: "production", APP_ORIGIN: "https://bigbungi.com", HOME_AI_ENABLED: "true" } };
  const google = { GOOGLE_CLIENT_ID: "google-id", GOOGLE_CLIENT_SECRET: "google-secret" };
  const vars = { ...google, SAAS_HOME_AI_KEY_MODE: "reuse-active", OPENAI_API_KEY: "unverified" };
  const active = async () => Response.json({ ok: true, environment: "production", features: { homeAI: true } });
  const unexpected = async () => assert.fail("unexpected provider request");
  const kept = structuredClone(config);
  assert.deepEqual(await prepareReleaseSecrets(kept, vars, { fetcher: active, verify: unexpected }), google);
  assert.deepEqual(kept.secrets.required, ["OPENAI_API_KEY"]);
  assert.equal(kept.vars.HOME_AI_ENABLED, "true");

  const inactive = async () => Response.json({ ok: true, environment: "production", features: { homeAI: false } });
  const verify = async key => { assert.equal(key, "unverified"); throw new Error("rejected by provider"); };
  await assert.rejects(prepareReleaseSecrets(config, vars, { fetcher: inactive, verify }), /rejected by provider/);
  await assert.rejects(prepareReleaseSecrets(config, { ...vars, SAAS_HOME_AI_KEY_MODE: "verify-and-install" },
    { fetcher: unexpected, verify }), /rejected by provider/);
  await assert.rejects(prepareReleaseSecrets(config, vars, {
    fetcher: async () => new Response(null, { status: 503 }), verify: unexpected,
  }), /HTTP 503/);
  const newKey = await prepareReleaseSecrets(config, vars, {
    fetcher: inactive, verify: async key => assert.equal(key, "unverified"),
  });
  assert.equal(newKey.OPENAI_API_KEY, vars.OPENAI_API_KEY);
  const initial = structuredClone(config);
  assert.deepEqual(await prepareReleaseSecrets(initial, { ...vars, OPENAI_API_KEY: "" }, {
    fetcher: inactive, verify: unexpected,
  }), google);
  assert.equal(initial.vars.HOME_AI_ENABLED, "false");
});
