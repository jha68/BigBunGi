import { test } from "node:test";
import assert from "node:assert/strict";
import { AI_TRANSFER_VERSION } from "../../shared/service-policy.mjs";
import { AI_REQUEST_MAX_BYTES } from "../../shared/ai-limits.mjs";
import {
  accountStorage,
  accountApi,
  createServerAI,
} from "../src/saas-client.js";
function approvedAI(api) {
  const generate = createServerAI(api);
  return (params) => generate({
    ...params, transferProvider: params.task === "study-filtered" ? "openai" : "workers-ai",
    authorizeTransfer: async () => {},
  });
}

test("network failures and non-JSON server pages get usable Korean errors", async () => {
  await assert.rejects(accountApi(null, async () => { throw new TypeError("Failed to fetch"); })("/session"), /인터넷 연결/);
  await assert.rejects(accountApi(null, async () => new Response("<html>Bad Gateway</html>",{status:502}))("/session"), /서버 응답을 확인하지 못했습니다/);
  await assert.rejects(accountApi(null, async () => Response.json(null))("/session"), /서버 응답 형식/);
});
test("deleted or expired AI recovery records never trigger a new POST, including repeat clicks", async () => {
  for (const status of ["deleted", "expired"]) {
    let posts = 0;
    const ai = approvedAI(async (_path, method) => { if (method === "POST") posts++; return { status }; });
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
  await assert.rejects(approvedAI(api)(params), /Connection lost/);
  assert.equal((await approvedAI(api)(params)).text, "Completed answer");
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
  const answer = await approvedAI(api)({
    requestId: "cancel-race-123",
    signal: controller.signal,
  });
  assert.equal(answer.text, "Already completed");
});

const aiParams = {
  requestId: "test-request-id", task: "chat", question: "무엇이 문제인가요?",
  context: { currentCode: "print(10)" }, conversationId: "t1-01", epoch: 0,
};

test("chat sends at most six successful pairs without UI metadata or mutating the transcript", async () => {
  const posts = [];
  const ai = approvedAI(async (path, method, body) => {
    if (!method) return { status: "new" };
    posts.push(body);
    return { text: "답변" };
  });
  const history = Array.from({ length: 32 }, (_, i) => ({
    question: String(i), answer: "가".repeat(3000), status: "complete", id: String(i),
  }));
  history.push({ status: "pending", question: "unfinished", answer: "partial" });
  assert.ok(Buffer.byteLength(JSON.stringify(history)) > AI_REQUEST_MAX_BYTES);
  await ai({ ...aiParams, history });
  assert.deepEqual(posts[0].history, history.slice(26, 32).map(({ question, answer }) => ({ question, answer })));
  assert.equal(history.length, 33);
  await ai({ ...aiParams, task: "study-filtered", history });
  assert.deepEqual(posts[1].history, []);
  await ai({ ...aiParams, task: "study", context: { highlightOnly: true }, history });
  assert.deepEqual(posts[2].history, []);
});

test("chat measures serialized UTF-8 and drops the oldest pairs before any current code or question", async () => {
  const context = { currentCode: "한".repeat(60000) };
  const history = Array.from({ length: 6 }, (_, i) => ({
    question: "설명\n" + i, answer: "가".repeat(30000),
  }));
  let sent;
  const ai = approvedAI(async (path, method, body) => {
    if (!method) return { status: "new" };
    sent = body;
    return { text: "ok" };
  });
  await ai({ ...aiParams, history, context });
  assert.ok(Buffer.byteLength(JSON.stringify(sent)) <= AI_REQUEST_MAX_BYTES);
  assert.deepEqual(sent.context, context);
  assert.equal(sent.question, aiParams.question);
  assert.deepEqual(sent.history, [{ question: "설명\n5", answer: "가".repeat(24000) }]);
  assert.equal(history[5].answer.length, 30000);
  const tooBig = { currentCode: "\u0001".repeat(60000) };
  await assert.rejects(ai({ ...aiParams, context: tooBig }), { status: 413, terminal: true });
});

test("notes retain every completed pair or stop before generation, with recovery checked first", async () => {
  const posts = [];
  let previous = { status: "new" };
  const ai = approvedAI(async (path, method, body) => {
    if (!method) return previous;
    posts.push(body);
    return { text: "ok" };
  });
  const history = Array.from({ length: 10 }, (_, i) => ({
    question: "Q" + i, answer: "가".repeat(10000),
  }));
  const params = { ...aiParams, task: "notes", history, instructions: "예제를 포함해 줘." };
  await assert.rejects(ai(params), (e) => e.status === 413 && e.terminal && /대화 전체/.test(e.message));
  assert.equal(posts.length, 0);
  previous = { status: "succeeded", text: "복구된 답변" };
  assert.equal((await ai(params)).text, "복구된 답변");
  assert.equal(posts.length, 0);
  previous = { status: "new" };
  await ai({ ...params, history: [...history.slice(0, 8), { status: "error", answer: "partial" }] });
  assert.deepEqual(posts[0].history, history.slice(0, 8));
  assert.equal(posts[0].instructions, params.instructions);
  assert.equal(posts[0].context, undefined);
  assert.equal(posts[0].question, undefined);
});

test("incomplete responses stay recoverable and never publish an empty answer", async () => {
  const posts = [], displayed = [];
  const ai = approvedAI(async (path, method, body) => {
    if (!method) return { status: "new" };
    posts.push(body);
    return posts.length === 1 ? { text: "" } : { text: "완료" };
  });
  const params = { ...aiParams, onText: (text) => displayed.push(text) };
  await assert.rejects(ai(params), /답변을 확인/);
  await ai({ ...params, question: "수정" });
  assert.deepEqual(posts[0], posts[1]);
  assert.deepEqual(displayed, ["완료"]);
});

test("cancelling the status check aborts promptly without starting generation", async () => {
  const controller = new AbortController();
  const calls = [];
  const ai = approvedAI(async (path, method, body, { signal }) => {
    calls.push(path);
    return new Promise((_, reject) => signal.addEventListener("abort", () => reject(signal.reason)));
  });
  const request = ai({ ...aiParams, signal: controller.signal });
  controller.abort();
  await assert.rejects(request, { name: "AbortError" });
  assert.deepEqual(calls, ["/ai/" + aiParams.requestId]);
});

test("only uncertain outcomes keep the exact request snapshot for a retry", async () => {
  const posts = [];
  const ai = approvedAI(async (path, method, body) => {
    if (!method) return { status: "new" };
    posts.push(body);
    if (posts.length === 1) throw new TypeError("lost response");
    if (posts.length === 3) throw Object.assign(new Error("bad input"), { status: 400 });
    return { text: "ok" };
  });
  const context = { currentCode: "first" };
  await assert.rejects(ai({ ...aiParams, context }), /lost response/);
  context.currentCode = "changed";
  await ai({ ...aiParams, context });
  assert.deepEqual(posts[1], posts[0]);
  assert.equal(posts[1].context.currentCode, "first");
  await assert.rejects(ai({ ...aiParams, context }), /bad input/);
  assert.equal(posts[2].context.currentCode, "changed");
  await ai(aiParams);
  assert.deepEqual(posts[3].context, aiParams.context);
});

test("an acknowledged cancellation does not retain the generation payload", async () => {
  const controller = new AbortController();
  const posts = [];
  const ai = approvedAI(async (path, method, body) => {
    if (!method) return { status: "new" };
    if (path.endsWith("/cancel")) return { status: "cancelled" };
    posts.push(body);
    if (posts.length > 1) return { text: "다음 답변" };
    queueMicrotask(() => controller.abort());
    return new Promise(() => {});
  });
  await assert.rejects(ai({ ...aiParams, signal: controller.signal }), { name: "AbortError", terminal: true });
  await ai({ ...aiParams, question: "다음 질문" });
  assert.equal(posts[1].question, "다음 질문");
});

test("exhausted accounts recover prior answers and notes without a new generation", async () => {
  const calls = [];
  let status = "succeeded";
  const ai = approvedAI(async (path, method) => {
    calls.push([path, method]);
    return { status, text: "마지막 답변" };
  });
  for (const task of ["chat", "study-filtered", "notes"]) {
    const params = { ...aiParams, task, recoveryOnly: true };
    status = "succeeded";
    assert.equal((await ai(params)).text, "마지막 답변");
    status = "new";
    await assert.rejects(ai(params), { terminal: true, message: /복구할 답변/ });
    await assert.rejects(ai({ ...params, requestId: undefined }), { terminal: true });
    await assert.rejects(ai({ ...params, requestId: "../invalid" }), { terminal: true });
  }
  assert.equal(calls.length, 6);
  assert.ok(calls.every(([path, method]) => path === "/ai/" + aiParams.requestId && !method));
});

test("AI throttling shows a retry time, preserves the server explanation and never auto-retries", async () => {
  const message = "최근 10분간 요청 한도에 도달했습니다.";
  let calls = 0;
  const api = accountApi("A", async () => {
    calls++;
    return Response.json(
      { error: message },
      { status: 429, headers: { "Retry-After": "127" } },
    );
  });
  await assert.rejects(api("/ai", "POST", aiParams), (error) =>
    error.status === 429 && error.message.startsWith(message) && error.message.includes("재시도 가능 시각"),
  );
  assert.equal(calls, 1);
  await assert.rejects(api("/state"), { status: 429, message });
});

test("preview must approve the exact frozen request before recording or sending a turn", async () => {
  const calls = [];
  let recovered = false;
  const ai = createServerAI(async (_path, method, body) => {
    if (!method) return recovered ? { status: "succeeded", text: "복구" } : { status: "new" };
    calls.push(body);
    if (calls.length === 2) throw new TypeError("lost response");
    return { text: "ok" };
  });
  const params = { ...aiParams, task: "study-filtered", conversationId: "home", transferProvider: "openai",
    context: { documents: [{ id: "t1-01", source: "notes", title: "연습", text: "original" }] },
    beforeSend: () => calls.push("record"),
  };
  await assert.rejects(ai(params), /동의/);
  await assert.rejects(ai({ ...params, authorizeTransfer() { throw new Error("declined"); } }), /declined/);
  assert.deepEqual(calls, []);
  const previews = [];
  params.authorizeTransfer = async payload => {
    previews.push(structuredClone(payload));
    payload.context.documents[0].text = "do not send mutated content";
  };
  await assert.rejects(ai(params), /lost response/);
  params.context.documents[0].text = "new edit";
  await ai(params);
  assert.deepEqual(previews[0], previews[1]);
  assert.deepEqual(calls, ["record", previews[0], "record", previews[1]]);
  assert.equal(previews[0].transferVersion, AI_TRANSFER_VERSION);
  assert.equal(previews[0].transferProvider, "openai");
  recovered = true;
  assert.equal((await ai(params)).text, "복구");
  assert.equal(previews.length, 2);
});

test("a cancelled transfer preview cannot post a request or a cancellation", async () => {
  const controller = new AbortController();
  const ai = createServerAI(async (_path, method) => {
    assert.equal(method, undefined);
    return { status: "new" };
  });
  await assert.rejects(ai({
    ...aiParams, signal: controller.signal, transferProvider: "workers-ai",
    authorizeTransfer: async () => controller.abort(),
    beforeSend: () => assert.fail("cancelled turn"),
  }), { name: "AbortError" });
});
