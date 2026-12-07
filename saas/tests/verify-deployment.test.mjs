import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { verifyDeployment } from "../verify-deployment.mjs";

const origin = "https://bigbungi-saas-staging.example.workers.dev";
const config = { vars: {
  APP_ORIGIN: origin, ENVIRONMENT: "staging", PAYMENTS_MODE: "disabled",
  AI_ENABLED: "false", PAYMENTS_ENABLED: "false",
} };
const bytes = Buffer.from("verified Python wheel"), route = "/pyodide/0.27.7/package.whl";
const manifest = { [route]: { size: bytes.length, sha256: createHash("sha256").update(bytes).digest("hex") } };
const health = { ok: true, environment: "staging", payments: "disabled", features: { ai: false, payments: false } };
function healthy(url) {
  const path = new URL(url).pathname;
  if (path === "/") return new Response('<html><div id="root"></div></html>');
  if (path === route) return new Response(bytes);
  const payloads = {
    "/api/health": health,
    "/edition.json": { edition: "saas" },
    "/content/catalog.json": Array(50).fill({}),
    "/content/mock-exams/index.json": Array(11).fill({}),
  };
  assert.ok(path in payloads, path);
  return Response.json(payloads[path]);
}

test("deployment retries transient edge and R2 errors and verifies every check before succeeding", async () => {
  let homes = 0, wheels = 0;
  const waits = [], logs = [];
  await verifyDeployment(config, manifest, {
    fetcher: async (url, options) => {
      assert.equal(options.redirect, "manual");
      assert.equal(options.cache, "no-store");
      assert.ok(options.signal instanceof AbortSignal);
      if (url === origin + "/" && ++homes === 1) return new Response(null, { status: 404 });
      if (url === origin + route && ++wheels === 1) return new Response(null, { status: 503 });
      return healthy(url);
    },
    wait: async (ms) => waits.push(ms), log: (text) => logs.push(text), attempts: 3,
  });
  assert.equal(homes, 3);
  assert.equal(wheels, 2);
  assert.deepEqual(waits, [5000, 5000]);
  assert.match(logs[0], /HTTP 404/);
  assert.match(logs[1], /HTTP 503/);
  assert.match(logs[2], /R2 hashes verified/);
});

test("temporary connection errors retry with a useful diagnostic", async () => {
  let calls = 0;
  const logs = [];
  await verifyDeployment(config, manifest, {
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
  await assert.rejects(verifyDeployment(config, manifest, {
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
  await assert.rejects(verifyDeployment(config, manifest, {
    fetcher: async (_url, options) => {
      assert.equal(options.redirect, "manual");
      return new Response(null, { status: 302, headers: { Location: "https://login.example/" } });
    }, log: () => {}, attempts: 1,
  }), /HTTP 302/);
});

test("HTTP 200 alone cannot accept wrong settings, edition, catalog, mock exams or runtime bytes", async () => {
  for (const [path, response, expected] of [
    ["/api/health", () => Response.json({ ...health, features: { ai: true, payments: false } }), /feature settings/],
    ["/api/health", () => new Response("<html>unavailable</html>"), /invalid JSON/],
    ["/edition.json", () => Response.json({ edition: "unexpected" }), /SaaS edition/],
    ["/content/catalog.json", () => Response.json(Array(49).fill({})), /50 problems/],
    ["/content/mock-exams/index.json", () => Response.json(Array(10).fill({})), /11 mock exams/],
    [route, () => new Response("modified Python wheel"), /SHA-256 mismatch/],
  ]) {
    await assert.rejects(verifyDeployment(config, manifest, {
      fetcher: async (url) => new URL(url).pathname === path ? response() : healthy(url),
      log: () => {}, attempts: 1,
    }), expected);
  }
});
