import { test } from "node:test";
import assert from "node:assert/strict";
import {
  accountStorage,
  accountApi,
  createServerAI,
} from "../src/saas-client.js";
test("network failures and non-JSON server pages get usable Korean errors", async () => {
  await assert.rejects(accountApi(null, async () => { throw new TypeError("Failed to fetch"); })("/session"), /인터넷 연결/);
  await assert.rejects(accountApi(null, async () => new Response("<html>Bad Gateway</html>",{status:502}))("/session"), /서버 응답을 확인하지 못했습니다/);
  await assert.rejects(accountApi(null, async () => Response.json(null))("/session"), /서버 응답 형식/);
});
test("deleted or expired AI recovery records never trigger a new POST, including repeat clicks", async () => {
  for (const status of ["deleted", "expired"]) {
    let posts = 0;
    const ai = createServerAI(async (_path, method) => { if (method === "POST") posts++; return { status }; });
    for (let i=0;i<2;i++) await assert.rejects(ai({ requestId:"removed-response-id" }), error => error.unavailable === status);
    assert.equal(posts,0);
  }
});
test("browser keys isolate guests/accounts and every account request carries its original identity", async () => {
  const keys = ["guest", "A", "B"].flatMap((id) =>
    Object.values(accountStorage(id)),
  );
  assert.equal(new Set(keys).size, 6);
  await accountApi("A", async (url, options) => {
    assert.equal(url, "/api/state");
    assert.equal(options.headers["X-BigBunGi-Account"], "A");
    assert.equal(options.credentials, "same-origin");
    assert.equal(options.cache, "no-store");
    return Response.json({ revision: 1 });
  })("/state", "PUT", { revision: 0, state: {} });
});
test("lost AI response can be recovered after provider remount without a second generation", async () => {
  let saved = null,
    count = 0;
  const api = async (path, method, body) => {
    if (method !== "POST")
      return saved ? { status: "succeeded", ...saved } : { status: "new" };
    count++;
    saved = { text: "Completed answer", requestId: body.requestId };
    throw new TypeError("Connection lost");
  };
  const params = {
    requestId: "persisted-turn-123",
    task: "chat",
    context: {},
    question: "Help",
    history: [],
  };
  await assert.rejects(createServerAI(api)(params), /Connection lost/);
  assert.equal((await createServerAI(api)(params)).text, "Completed answer");
  assert.equal(count, 1);
});
test("AI cancel awaits server acknowledgement; completed race returns the charged answer", async () => {
  const controller = new AbortController();
  const api = async (path, method) => {
    if (method !== "POST") return { status: "new" };
    if (path.endsWith("/cancel"))
      return { status: "succeeded", text: "Already completed" };
    queueMicrotask(() => controller.abort());
    return new Promise(() => {});
  };
  const answer = await createServerAI(api)({
    requestId: "cancel-race-123",
    signal: controller.signal,
  });
  assert.equal(answer.text, "Already completed");
});
