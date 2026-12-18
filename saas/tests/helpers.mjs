import { Miniflare, convertV4MiniflareOptions } from "miniflare";
import { fetch as mockFetch, MockAgent } from "undici";
import { build } from "esbuild";
import { readFile, readdir } from "node:fs/promises";
import { createHash, randomUUID } from "node:crypto";
import { RECORD_RATE, BULK_RECORD_RATE } from "../record-policy.mjs";
import { GOOGLE_LOGIN_RATE } from "../login-rate-limit.mjs";
import { AI_TRANSFER_VERSION } from "../../shared/service-policy.mjs";
import { AI_GENERATION_RATE } from "../ai-policy.mjs";
export const origin = "https://staging.bigbungi.example";
export const hash = (text) => createHash("sha256").update(text).digest("hex");
export const timestamp = () => Math.floor(Date.now() / 1000);
export const state = {
  drafts: { "t1-01": 'print("account A")' },
  answers: {},
  notes: { "t1-01": "private note A" },
  progress: {},
  highlights: {},
  selected: "t1-01",
};
export const turn = {
  id: "turn-12345678",
  question: "private question A",
  answer: "private answer A",
  error: "",
  status: "complete",
  model: "server",
  contextLines: 1,
  withExecution: false,
  at: new Date().toISOString(),
};
export async function fixture(overrides = {}, options = {}) {
  const bundle = await build({
    entryPoints: [new URL("../worker.mjs", import.meta.url).pathname],
    bundle: true,
    write: false,
    format: "esm",
    platform: "browser",
  });
  const mock = new MockAgent();
  mock.disableNetConnect();
  const bindings = {
    APP_ORIGIN: origin,
    ENVIRONMENT: "staging",
    AI_ENABLED: "true",
    GOOGLE_CLIENT_ID: "test-google-client",
    GOOGLE_CLIENT_SECRET: "test-google-secret",
    GEMINI_API_KEY: "server-only-gemini",
    ...overrides,
  };
  const { ratelimits, ...restOptions } = options;
  const mf = new Miniflare(convertV4MiniflareOptions({
    modules: true,
    script: bundle.outputFiles[0].text,
    compatibilityDate: "2026-07-01",
    cf: false,
    d1Databases: ["DB"],
    ratelimits: {
      GOOGLE_LOGIN_LIMITER: { namespace_id: "1652078101", simple: GOOGLE_LOGIN_RATE },
      RECORD_LIMITER: { namespace_id: "1652078107", simple: RECORD_RATE },
      BULK_RECORD_LIMITER: { namespace_id: "1652078109", simple: BULK_RECORD_RATE },
      AI_GENERATION_LIMITER: { namespace_id: "1652078105", simple: AI_GENERATION_RATE },
      ...ratelimits,
    },
    bindings,
    // Miniflare 5 routes outbound requests through an explicit service.
    // No request may fall through to a live provider during tests.
    outboundService: async request => {
      const response = await mockFetch(request.url, {
        method: request.method,
        headers: Object.fromEntries(request.headers),
        body: request.body ? await request.text() : undefined,
        dispatcher: mock,
        redirect: "error",
      });
      return new Response(response.body, response);
    },
    ...restOptions,
  }));
  const db = await mf.getD1Database("DB");
  // D1 exec is line-oriented; prepare executes entire trigger statements.
  try {
    const directory = new URL("../migrations/", import.meta.url);
    for (const file of (await readdir(directory)).filter((name) => name.endsWith(".sql")).sort()) {
      const sql = (await readFile(new URL(file, directory), "utf8")).replace(/^\s*--.*$/gm, "");
      for (const statement of sql.match(/CREATE TRIGGER[\s\S]*?\nEND;|[^\s][^;]*;/g))
        await db.prepare(statement).run();
    }
  } catch (error) {
    await mf.dispose();
    throw error;
  }
  // Miniflare rolls each limiter over at wall-clock boundaries. Start tests
  // that compare consecutive requests in the same bucket away from its edge.
  for (const { simple } of Object.values(ratelimits || {})) {
    if (simple?.limit !== 1) continue;
    const period = simple.period * 1000;
    const remaining = period - Date.now() % period;
    if (remaining < 1500) await new Promise(resolve => setTimeout(resolve, remaining + 20));
  }
  const call = (
    path,
    { method = "GET", body, user, cookie, headers = {}, ...rest } = {},
  ) =>
    mf.dispatchFetch(origin + "/api" + path, {
      method,
      headers: {
        Origin: origin,
        "Content-Type": "application/json",
        ...(user ? { Cookie: user.cookie, "X-BigBunGi-Account": user.id } : {}),
        ...(cookie ? { Cookie: cookie } : {}),
        ...headers,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      ...rest,
    });
  const user = async (sub = randomUUID(), { consent = true } = {}) => {
    const id = randomUUID(),
      token = randomUUID();
    await db
      .prepare(
        "INSERT INTO users(id,google_sub,email,name,created_at) VALUES(?,?,?,?,?)",
      )
      .bind(id, sub, id + "@example.com", "Test User", timestamp())
      .run();
    await db
      .prepare("INSERT INTO sessions VALUES(?,?,?)")
      .bind(hash(token), id, timestamp() + 86400)
      .run();
    // Most generation tests start after opt-in. Consent tests and the UI
    // harness start with a fresh account and use the real consent endpoints.
    if (consent) await db.batch(["openai", "workers-ai", "gemini"].map(provider =>
      db.prepare("INSERT INTO ai_transfer_consents(user_id,provider,version,accepted_at) VALUES(?,?,?,unixepoch())")
        .bind(id, provider, AI_TRANSFER_VERSION)));
    return { id, cookie: "__Host-bigbungi-saas=" + token, sub };
  };
  return {
    mf,
    db,
    mock,
    call,
    user,
    bindings,
    close: async () => { await mf.dispose(); await mock.close(); },
  };
}
export function gemini(
  f,
  { status = 200, finish = "STOP", text = "모의 AI 답변", delay = 0, beforeReply } = {},
) {
  const response = {
    candidates: [{ finishReason: finish, content: { parts: [{ text }] } }],
  };
  const scope = f.mock
    .get("https://generativelanguage.googleapis.com")
    .intercept({
      path: "/v1beta/models/gemini-2.5-flash:generateContent",
      method: "POST",
    })
    .reply(status, beforeReply ? async () => {
      await beforeReply();
      return response;
    } : response);
  if (delay) scope.delay(delay);
  return scope;
}
export const aiBody = (requestId = randomUUID()) => ({
  transferVersion: AI_TRANSFER_VERSION, transferProvider: "gemini",
  requestId,
  conversationId: "t1-01", epoch: 0,
  question: "결측치를 처리하려면?",
  context: { problem: { id: "t1-01" }, currentCode: "print(1)" },
  history: [],
  task: "chat",
});
