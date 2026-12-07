import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import { serveRunner } from "../runner/http.mjs";

test("the frame checks both sender and origin and relays only the active run over its private port", async () => {
  const parent = {}, origin = "https://app.example";
  const listeners = new Map(), replies = [], jobs = [];
  const runtime = { postMessage: data => jobs.push(data), close() {} };
  const app = { postMessage: data => replies.push(data), close() {} };
  let worker;
  const window = {
    addEventListener: (type, fn) => listeners.set(type, fn),
    removeEventListener: type => listeners.delete(type),
  };
  runInNewContext(await readFile(new URL("../runner/frame.js", import.meta.url), "utf8"), {
    parent, window, document: { documentElement: { dataset: { appOrigin: origin } } },
    MessageChannel: class { port1 = runtime; port2 = {}; },
    Worker: class {
      constructor() { worker = this; }
      postMessage({ type }, ports) { assert.equal(type, "init"); assert.equal(ports.length, 1); }
      terminate() { this.terminated = true; }
    },
  });
  const connect = listeners.get("message");
  const event = { source: parent, origin, data: { type: "connect", version: "123456789abc" }, ports: [app] };
  connect({ ...event, origin: "https://elsewhere.example" });
  connect({ ...event, source: {} });
  assert.equal(worker, undefined);
  connect(event);
  assert.ok(worker);
  assert.equal(worker.onmessage, undefined);
  assert.equal(listeners.has("message"), false);
  const emit = data => runtime.onmessage({ data });
  emit({ type: "ready", version: "3.12" });
  app.onmessage({ data: { type: "run", id: 5, code: "print(1)", files: {}, extra: "unused" } });
  assert.equal(jobs[0].extra, undefined);
  emit({ type: "result", id: 3, result: {} });
  emit({ type: "executing", id: 5 });
  emit({ type: "executing", id: 5 });
  emit({ type: "result", id: 5, result: { stdout: "1", extra: "unused" } });
  emit({ type: "result", id: 5, result: {} });
  assert.deepEqual(replies.map(r => r.type), ["ready", "executing", "result"]);
  assert.equal(replies.at(-1).result.stdout, "1");
  assert.equal(replies.at(-1).result.extra, undefined);
  app.onmessage({ data: { type: "dispose" } });
  assert.ok(worker.terminated);
});

test("the runtime has read-only routes, no account API and a worker-specific network policy", async () => {
  const env = { APP_ORIGIN: "https://app.example", ASSETS: { fetch: () => new Response("fixture") } };
  const request = (path, method = "GET") => serveRunner(new Request("https://runner.example" + path, { method }), env, {});
  assert.equal((await request("/api/session")).status, 404);
  assert.equal((await request("/content/data/t1-01/customers.csv")).status, 404);
  assert.equal((await request("/frame.js", "POST")).status, 405);
  const policy = (await request("/python-worker.js")).headers.get("Content-Security-Policy");
  assert.match(policy, /connect-src 'self'(?:;|$)/);
  assert.match(policy, /script-src 'self' 'wasm-unsafe-eval'(?:;|$)/);
  assert.match(policy, /worker-src 'none'(?:;|$)/);
});
