import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { verifyDeployment, verifyRunner } from "../verify-deployment.mjs";
import { serveRunner } from "../runner/http.mjs";
import { appHeaders } from "../app-headers.mjs";

const origin = "https://bigbungi-saas-staging.example.workers.dev";
const runner = "https://bigbungi-python-staging.example.workers.dev";
const config = { vars: {
  APP_ORIGIN: origin, ENVIRONMENT: "staging", PAYMENTS_MODE: "disabled",
  AI_ENABLED: "false", PAYMENTS_ENABLED: "false",
} };
const bytes = Buffer.from("verified Python wheel"), route = "/pyodide/0.27.7/package.whl";
const manifest = { [route]: { size: bytes.length, sha256: createHash("sha256").update(bytes).digest("hex") } };
const health = { ok: true, environment: "staging", payments: "disabled", features: { ai: false, payments: false } };
const html = '<html><script id="theme-init">init()</script><div id="root"></div></html>';
function healthy(url) {
  const path = new URL(url).pathname;
  if (new URL(url).origin === runner) return serveRunner(new Request(url), {
    APP_ORIGIN: origin, ASSETS: { fetch: () => new Response("/* script */", { headers: { "Content-Type": "text/javascript" } }) },
    PYODIDE_R2: { get: () => ({ size: bytes.length, body: bytes }) },
  }, manifest);
  if (path === "/") return new Response(html, { headers: appHeaders(html, runner) });
  if (path === "/python-worker.js") return new Response(null, { status: 410 });
  const payloads = {
    "/api/health": health,
    "/edition.json": { edition: "saas" },
    "/python-runner.json": { origin: runner },
    "/content/catalog.json": Array(50).fill({}),
    "/content/mock-exams/index.json": Array(11).fill({}),
  };
  assert.ok(path in payloads, path);
  return Response.json(payloads[path]);
}

test("deployment retries transient edge errors and checks the configured runner", async () => {
  let homes = 0;
  const waits = [], logs = [];
  await verifyDeployment(config, runner, {
    fetcher: async (url, options) => {
      assert.equal(options.redirect, "manual");
      assert.equal(options.cache, "no-store");
      assert.ok(options.signal instanceof AbortSignal);
      if (url === origin + "/" && ++homes === 1) return new Response(null, { status: 404 });
      return healthy(url);
    },
    wait: async (ms) => waits.push(ms), log: (text) => logs.push(text), attempts: 3,
  });
  assert.equal(homes, 2);
  assert.deepEqual(waits, [5000]);
  assert.match(logs[0], /HTTP 404/);
  assert.match(logs[1], /Python isolation/);
});

test("runner release requires the frame and worker policies, an absent API and correct R2 bytes", async () => {
  await verifyRunner(runner, origin, manifest, { fetcher: healthy, attempts: 1, log: () => {} });
  for (const [badPath, expected] of [["/frame", /frame origin or policy/], ["/python-worker.js", /worker policy/],
    ["/api/health", /HTTP 200/], [route, /SHA-256 mismatch/]]) {
    await assert.rejects(verifyRunner(runner, origin, manifest, {
      fetcher: url => url === runner + badPath ? new Response("invalid") : healthy(url), attempts: 1, log: () => {},
    }), expected);
  }
});

test("temporary connection errors retry with a useful diagnostic", async () => {
  let calls = 0;
  const logs = [];
  await verifyDeployment(config, runner, {
    fetcher: async (url) => {
      if (++calls === 1) throw new TypeError("fetch failed", { cause: { code: "ECONNRESET" } });
      return healthy(url);
    },
    wait: async () => {}, log: (value) => logs.push(value), attempts: 2,
  });
  assert.match(logs[0], /ECONNRESET/);
});

test("persistent denial stays failed, reports URL/status/CF-Ray and never logs response contents", async () => {
  let calls = 0, waits = 0;
  const logs = [];
  await assert.rejects(verifyDeployment(config, runner, {
    fetcher: async () => {
      calls++;
      return new Response("sensitive provider response must not be logged", { status: 403, headers: { "cf-ray": "test-ray" } });
    },
    wait: async () => { waits++; }, log: (value) => logs.push(value), attempts: 3,
  }), (error) => error.message.includes(origin + "/") && /after 3 attempts.*HTTP 403.*test-ray/.test(error.message));
  assert.equal(calls, 3);
  assert.equal(waits, 2);
  assert.equal(logs.join(" ").includes("sensitive provider"), false);
});

test("redirects are rejected instead of following a login wall to an unrelated HTTP 200", async () => {
  await assert.rejects(verifyDeployment(config, runner, {
    fetcher: async (_url, options) => {
      assert.equal(options.redirect, "manual");
      return new Response(null, { status: 302, headers: { Location: "https://login.example/" } });
    }, log: () => {}, attempts: 1,
  }), /HTTP 302/);
});

test("HTTP 200 alone cannot accept wrong settings, edition, catalog, mock exams or runner origin", async () => {
  for (const [path, response, expected] of [
    ["/", () => new Response(html, { headers: appHeaders(html, origin) }), /Content-Security-Policy/],
    ["/", () => new Response(html.replace("init()", "updated()"), { headers: appHeaders(html, runner) }), /Content-Security-Policy/],
    ["/", () => new Response(html, { headers: { ...appHeaders(html, runner), "X-Content-Type-Options": "" } }), /X-Content-Type-Options/],
    ["/api/health", () => Response.json({ ...health, features: { ai: true, payments: false } }), /feature settings/],
    ["/api/health", () => new Response("<html>unavailable</html>"), /invalid JSON/],
    ["/edition.json", () => Response.json({ edition: "unexpected" }), /SaaS edition/],
    ["/content/catalog.json", () => Response.json(Array(49).fill({})), /50 problems/],
    ["/content/mock-exams/index.json", () => Response.json(Array(10).fill({})), /11 mock exams/],
    ["/python-runner.json", () => Response.json({ origin }), /unexpected Python origin/],
  ]) {
    await assert.rejects(verifyDeployment(config, runner, {
      fetcher: async (url) => new URL(url).pathname === path ? response() : healthy(url),
      log: () => {}, attempts: 1,
    }), expected);
  }
});
