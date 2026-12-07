import { createHash, randomBytes, randomUUID } from "node:crypto";

export async function verifyPracticeAI(origin, sql, fetcher = fetch) {
  // Use a short-lived synthetic session on this deployment's isolated database.
  const id = `deploy-check-${randomUUID()}`;
  const token = randomBytes(32).toString("hex");
  const hash = createHash("sha256").update(token).digest("hex");
  const now = Math.floor(Date.now() / 1000);
  const headers = { Origin: origin, Cookie: `__Host-bigbungi-saas=${token}`, "X-BigBunGi-Account": id };

  async function read(path, task) {
    const response = await fetcher(origin + path, {
      method: task ? "POST" : "GET",
      headers: { ...headers, ...(task ? { "Content-Type": "application/json" } : {}) },
      body: task ? JSON.stringify({ requestId: randomUUID(), conversationId: "t1-01", epoch: 0, ...task }) : undefined,
      signal: AbortSignal.timeout(task ? 100000 : 15000),
      redirect: "manual",
    });
    if (!response.ok) {
      await response.body?.cancel();
      throw new Error(`Workers AI deployment check ${task?.task || "session"} failed (HTTP ${response.status}).`);
    }
    return response.json();
  }

  try {
    // All SQL values are generated for this check. The session credential itself stays in memory.
    await sql(`INSERT INTO users(id,google_sub,email,name,created_at)
      VALUES ('${id}','${id}','${id}@example.invalid','Deployment check',${now});
      INSERT INTO sessions(token_hash,user_id,expires_at) VALUES ('${hash}','${id}',${now + 300});`);
    const question = "pandas에서 결측값 여부를 확인하는 메서드를 한 문장으로 알려 줘.";
    const answer = await read("/api/ai", { task: "chat", question, context: {
      problem: { id: "t1-01", title: "배포 확인용 연습", requirements: ["결측값 확인"] },
      currentCode: "df.isna()",
    } });
    if (!answer.text?.trim()) throw new Error("Workers AI deployment check returned an empty problem answer.");
    const note = await read("/api/ai", { task: "notes", history: [{ question, answer: answer.text, status: "complete" }] });
    if (!note.text?.trim()) throw new Error("Workers AI deployment check returned an empty study note.");
    const session = await read("/api/session");
    if (session.user?.id !== id || session.entitlements?.total !== 8)
      throw new Error("Workers AI deployment check did not debit one credit per completed request.");
  } finally {
    await sql(`DELETE FROM ai_request_context WHERE user_id='${id}';
      DELETE FROM ai_requests WHERE user_id='${id}';
      DELETE FROM sessions WHERE user_id='${id}';
      DELETE FROM credit_grants WHERE user_id='${id}';
      DELETE FROM users WHERE id='${id}';`);
  }
}
