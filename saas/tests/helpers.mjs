import { Miniflare, createFetchMock } from "miniflare";
import { build } from "esbuild";
import { readFile, readdir, mkdir, writeFile } from "node:fs/promises";
import { createHash, randomUUID } from "node:crypto";
import { GOOGLE_LOGIN_RATE } from "../login-rate-limit.mjs";
import { HOME_AI_RATE } from "../home-ai.mjs";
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
  await mkdir(new URL("../generated/", import.meta.url), { recursive: true });
  // Tests work even before a complete asset build.
  try {
    await readFile(new URL("../generated/r2-manifest.json", import.meta.url));
  } catch {
    await writeFile(
      new URL("../generated/r2-manifest.json", import.meta.url),
      "{}",
    );
  }
  const bundle = await build({
    entryPoints: [new URL("../worker.mjs", import.meta.url).pathname],
    bundle: true,
    write: false,
    format: "esm",
    platform: "browser",
  });
  const mock = createFetchMock();
  mock.disableNetConnect();
  const bindings = {
    APP_ORIGIN: origin,
    ENVIRONMENT: "staging",
    AI_ENABLED: "true",
    PAYMENTS_ENABLED: "true",
    PAYMENTS_MODE: "test",
    GOOGLE_CLIENT_ID: "test-google-client",
    GOOGLE_CLIENT_SECRET: "test-google-secret",
    GEMINI_API_KEY: "server-only-gemini",
    TOSS_PAYMENT_CLIENT_KEY: "test_ck_payment",
    TOSS_PAYMENT_SECRET_KEY: "test_sk_payment",
    TOSS_BILLING_CLIENT_KEY: "test_ck_billing",
    TOSS_BILLING_SECRET_KEY: "test_sk_billing",
    BILLING_ENCRYPTION_KEY: "a".repeat(64),
    LEGACY_OWNER_GOOGLE_SUB: "verified-owner",
    LEGACY_BACKUP_SHA256: "b".repeat(64),
    LEGACY_HISTORY_KEY: "c".repeat(64),
    ...overrides,
  };
  const mf = new Miniflare({
    modules: true,
    script: bundle.outputFiles[0].text,
    compatibilityDate: "2026-07-01",
    cf: false,
    d1Databases: ["DB", "LEGACY_DB"],
    r2Buckets: ["PYODIDE_R2"],
    ratelimits: {
      GOOGLE_LOGIN_LIMITER: { namespace_id: "1652078101", simple: GOOGLE_LOGIN_RATE },
      HOME_AI_LIMITER: { namespace_id: "1652078103", simple: HOME_AI_RATE },
    },
    bindings,
    fetchMock: mock,
    ...options,
  });
  const db = await mf.getD1Database("DB"),
    legacy = await mf.getD1Database("LEGACY_DB");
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
  await legacy.exec(
    await readFile(new URL("../../sync/schema.sql", import.meta.url), "utf8"),
  );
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
  const user = async (sub = randomUUID()) => {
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
    return { id, cookie: "__Host-bigbungi-saas=" + token, sub };
  };
  return {
    mf,
    db,
    legacy,
    mock,
    call,
    user,
    bindings,
    close: () => mf.dispose(),
  };
}
export function gemini(
  f,
  { status = 200, finish = "STOP", text = "모의 AI 답변", delay = 0 } = {},
) {
  const scope = f.mock
    .get("https://generativelanguage.googleapis.com")
    .intercept({
      path: "/v1beta/models/gemini-2.5-flash:generateContent",
      method: "POST",
    })
    .reply(status, {
      candidates: [{ finishReason: finish, content: { parts: [{ text }] } }],
    });
  if (delay) scope.delay(delay);
  return scope;
}
export const aiBody = (requestId = randomUUID()) => ({
  requestId,
  conversationId: "t1-01", epoch: 0,
  question: "결측치를 처리하려면?",
  context: { problem: { id: "t1-01" }, code: "print(1)" },
  history: [],
  task: "chat",
});

export function tossProvider(f) {
  const payments = new Map(),
    counts = { approved: 0, refunds: 0, issued: 0 };
  const controls = { dropNextApproval: false };
  f.mock
    .get("https://api.tosspayments.com")
    .intercept({ path: /^\/v1\//, method: "GET" })
    .reply((options) => {
      const id = decodeURIComponent(options.path.split("/").at(-1));
      const payment = payments.get(id);
      return {
        statusCode: payment ? 200 : 404,
        data: JSON.stringify(payment || { code: "NOT_FOUND_PAYMENT" }),
      };
    })
    .persist();
  f.mock
    .get("https://api.tosspayments.com")
    .intercept({ path: /^\/v1\//, method: "POST" })
    .reply(200, async (options) => {
      const input = await new Response(options.body).json();
      if (options.path.endsWith("/authorizations/issue")) {
        counts.issued++;
        return JSON.stringify({
          billingKey: "secret-billing-key",
          customerKey: input.customerKey,
        });
      }
      if (options.path.endsWith("/cancel")) {
        const payment = [...payments.values()].find((x) =>
          options.path.includes(x.paymentKey),
        );
        if (payment.status !== "CANCELED") counts.refunds++;
        payment.status = "CANCELED";
        payment.balanceAmount = 0;
        return JSON.stringify(payment);
      }
      if (!payments.has(input.orderId)) {
        counts.approved++;
        payments.set(input.orderId, {
          orderId: input.orderId,
          paymentKey: input.paymentKey || "pay_" + input.orderId,
          totalAmount: input.amount,
          balanceAmount: input.amount,
          status: "DONE",
          currency: "KRW",
          approvedAt: new Date().toISOString(),
        });
      }
      if (controls.dropNextApproval) {
        controls.dropNextApproval = false;
        return '{"incomplete":';
      }
      return JSON.stringify(payments.get(input.orderId));
    })
    .persist();
  return { payments, counts, controls };
}
