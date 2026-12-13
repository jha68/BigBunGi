import test from "node:test";
import assert from "node:assert/strict";
import { createPythonRunner } from "../src/python-runner.js";
import { runnerOrigin } from "../src/isolated-python-worker.js";

test("SaaS accepts only its configured isolated HTTPS service or two different loopback hosts", () => {
  const app = "https://bigbungi.com", runner = "https://bigbungi-python-production.example.workers.dev";
  assert.equal(runnerOrigin(runner, app), runner);
  assert.equal(runnerOrigin("http://localhost:3001", "http://127.0.0.1:3000"), "http://localhost:3001");
  for (const value of [app, app + ":3001", "https://python.bigbungi.com", "http://localhost:3001", runner + "/frame", runner.replace("https:", "http:")])
    assert.throws(() => runnerOrigin(value, app));
  assert.throws(() => runnerOrigin("http://localhost:3001", "http://localhost:3000"));
});

function setup(t, fetchFile) {
  const workers = [], timers = [], runtime = [], running = [], results = [];
  t.mock.method(globalThis, "setTimeout", (fire, ms) => {
    const timer = { fire, ms };
    timers.push(timer);
    return timer;
  });
  t.mock.method(globalThis, "clearTimeout", () => {});
  const runner = createPythonRunner({
    base: "/", fetchFile,
    createWorker() {
      const worker = {
        sent: [], postMessage(message) { this.sent.push(message); },
        terminate() { this.terminated = true; },
        emit(data) { this.onmessage({ data }); },
      };
      workers.push(worker);
      return worker;
    },
    onRuntime: state => runtime.push(state), onRunning: state => running.push(state),
    onResult: ({ id, submissionName, context }, result) => results.push({ id, submissionName, context, ...result }),
    notify: () => {},
  });
  runner.start();
  return { runner, workers, timers, runtime, running, results };
}
const practice = { id: "t1-01", code: "print(1)", files: [] };

test("practice snapshots stay with the matching callback and never travel to Python", async t => {
  const { runner, workers: [worker], results } = setup(t);
  worker.emit({ type: "ready" });
  const context = { answers: { a: "my manual input" } };
  await runner.run({ ...practice, context });
  const message = worker.sent.at(-1);
  assert.equal(Object.hasOwn(message, "context"), false);
  worker.emit({ type: "result", id: message.id, result: { stdout: "1" } });
  assert.equal(results[0].context, context);
});

test("retired workers, runs and timer callbacks cannot change the next execution", async t => {
  const { runner, workers, timers, runtime, running, results } = setup(t);
  const [old] = workers, [init] = timers;
  assert.equal(init.ms, 120000);
  init.fire();
  assert.equal(runtime.at(-1).error, true);
  runner.start();
  const next = workers[1];
  next.emit({ type: "ready", version: "3" });
  await runner.run(practice);
  const token = next.sent.at(-1).id, prep = timers.at(-1);
  old.onerror({ message: "stale" });
  old.emit({ type: "fatal", message: "stale" });
  old.emit({ type: "result", id: token, result: { stdout: "stale" } });
  init.fire();
  assert.equal(runtime.at(-1).ready, true);
  assert.equal(runner.busy, true);
  next.emit({ type: "packages", id: token });
  assert.match(running.at(-1).stage, /라이브러리/);
  next.emit({ type: "executing", id: token });
  assert.equal(timers.at(-1).ms, 60000);
  prep.fire();
  next.emit({ type: "result", id: token, result: { stdout: "1", answers: { a: 1 } }, duration: 0.1 });
  assert.equal(results.length, 1);
  assert.equal(results[0].id, practice.id);
  assert.equal(results[0].code, practice.code);
  await runner.run(practice);
  const second = next.sent.at(-1).id;
  assert.notEqual(second, token);
  next.emit({ type: "executing", id: token });
  next.emit({ type: "result", id: token, result: { error: "late" } });
  assert.match(running.at(-1).stage, /데이터/);
  next.emit({ type: "executing", id: second });
  timers.at(-1).fire();
  assert.match(results.at(-1).error, /60초/);
  assert.equal(next.terminated, true);
  assert.equal(workers.length, 3);
});

test("stop, preparation timeout, fatal error and disposal retire pending file loads", async t => {
  let resolveFile;
  const requests = [];
  const { runner, workers, timers, results, runtime } = setup(t, (url, { signal }) => {
    requests.push({ url, signal });
    return new Promise(resolve => { resolveFile = () => resolve(new Response("a\n1")); });
  });
  const mock = { ...practice, id: "attempt-r12-04", dataId: "r12-04", submissionName: "result.csv", files: [{ name: "test.csv" }] };
  workers[0].emit({ type: "ready" });
  const downloading = runner.run(mock);
  assert.equal(requests[0].url, "/content/mock-exams/data/r12-04/test.csv");
  runner.stop();
  assert.match(results.at(-1).error, /중지/);
  assert.ok(requests[0].signal.aborted);
  resolveFile();
  await downloading;
  assert.equal(workers[0].sent.length, 1);
  const next = workers[1];
  next.emit({ type: "ready" });
  await runner.run({ ...mock, files: [] });
  assert.equal(next.sent.at(-1).submissionName, "result.csv");
  assert.equal(timers.at(-1).ms, 120000);
  timers.at(-1).fire();
  assert.match(results.at(-1).error, /라이브러리/);
  workers[2].emit({ type: "ready" });
  await runner.run(practice);
  workers[2].onerror({ message: "broken worker" });
  assert.equal(runtime.at(-1).error, true);
  assert.equal(runner.busy, false);
  assert.match(results.at(-1).error, /broken worker/);
  runner.start();
  const init = timers.at(-1), count = runtime.length;
  runner.dispose();
  workers[3].emit({ type: "ready" });
  init.fire();
  assert.equal(runtime.length, count);
});
