import { createHash, randomBytes, randomUUID } from "node:crypto";
import { AI_TRANSFER_VERSION } from "../shared/service-policy.mjs";
import { AI_ACCOUNT_LIMIT } from "../shared/ai-limits.mjs";

export async function verifyPracticeAI(origin, sql, fetcher = fetch, { practice = true, home = false } = {}) {
  // A short-lived synthetic session tests the deployed providers without using
  // any customer data or reading the active provider keys into the workflow.
  const id = `deploy-check-${randomUUID()}`;
  const token = randomBytes(32).toString("hex");
  const hash = createHash("sha256").update(token).digest("hex");
  const now = Math.floor(Date.now() / 1000);
  const headers = { Origin: origin, Cookie: `__Host-bigbungi-saas=${token}`, "X-BigBunGi-Account": id };

  async function read(path, data, method = data ? "POST" : "GET") {
    const label = `AI deployment check ${data?.task || path}`;
    const response = await fetcher(origin + path, {
      method,
      headers: { ...headers, ...(data ? { "Content-Type": "application/json" } : {}) },
      body: data ? JSON.stringify(data) : undefined,
      signal: AbortSignal.timeout(data?.task ? 100000 : 15000),
      redirect: "manual",
      cache: "no-store",
    });
    if (!response.ok) {
      await response.body?.cancel();
      throw new Error(`${label} failed (HTTP ${response.status}).`);
    }
    const result = await response.json().catch(() => null);
    if (!result || (data?.task && (typeof result.text !== "string" || !result.text.trim())))
      throw new Error(`${label} returned an invalid response.`);
    return result;
  }

  const generate = task => read("/api/ai", {
    requestId: randomUUID(), conversationId: "t1-01", epoch: 0,
    transferVersion: AI_TRANSFER_VERSION,
    transferProvider: task.task === "study-filtered" ? "openai" : "workers-ai",
    ...task,
  });
  async function consent(provider, agree) {
    const status = agree
      ? await read("/api/ai-consent", { provider, version: AI_TRANSFER_VERSION, agreed: true })
      : await read("/api/ai-consent", { provider }, "DELETE");
    if (!Array.isArray(status.providers) || status.providers.includes(provider) !== agree)
      throw new Error("AI deployment consent verification failed.");
  }

  try {
    // All SQL values are generated for this check. The session credential itself stays in memory.
    await sql(`INSERT INTO users(id,google_sub,email,name,created_at)
      VALUES ('${id}','${id}','${id}@example.invalid','Deployment check',${now});
      INSERT INTO sessions(token_hash,user_id,expires_at) VALUES ('${hash}','${id}',${now + 300});`);
    if (practice) {
      await consent("workers-ai", true);
      const question = "pandas에서 결측값 여부를 확인하는 메서드를 한 문장으로 알려 줘.";
      const answer = await generate({ task: "chat", question, context: {
        problem: { id: "t1-01", title: "배포 확인용 연습", requirements: ["결측값 확인"] },
        currentCode: "df.isna()",
      } });
      await generate({ task: "notes", history: [{ question, answer: answer.text, status: "complete" }] });
      await consent("workers-ai", false);
    }
    if (home) {
      await consent("openai", true);
      await generate({
        conversationId: "home", task: "study-filtered",
        question: "예시 노트에서 연습한 내용을 한 문장으로 요약해 주세요.",
        context: { documents: [{ id: "t1-01", title: "연습용 기록", source: "notes", text: "pandas로 누락값을 찾았다." }] },
      });
      await consent("openai", false);
    }
    const session = await read("/api/session");
    const debits = (practice ? 2 : 0) + (home ? 1 : 0);
    if (session.user?.id !== id || session.entitlements?.limit !== AI_ACCOUNT_LIMIT ||
        session.entitlements.total !== AI_ACCOUNT_LIMIT - debits)
      throw new Error("AI deployment check did not debit one credit per completed request.");
  } finally {
    await sql(`DELETE FROM ai_request_context WHERE user_id='${id}';
      DELETE FROM ai_requests WHERE user_id='${id}';
      DELETE FROM sessions WHERE user_id='${id}';
      DELETE FROM credit_grants WHERE user_id='${id}';
      DELETE FROM users WHERE id='${id}';`);
  }
}
