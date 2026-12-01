import { stmt, now, fail, json, body } from "./common.mjs";
import {
  validState,
  validConversation,
  decryptSettings,
} from "../sync/worker.js";

const validId = (id) => /^(home|t[123]-\d{2}|r\d{2}-\d{2})$/.test(id);
const validTurns = (turns) =>
  Array.isArray(turns) &&
  turns.every(
    (turn) =>
      (!turn?.aiRequestId || /^[a-zA-Z0-9_-]{8,120}$/.test(turn.aiRequestId)) &&
      (turn?.aiTerminal === undefined || typeof turn.aiTerminal === "boolean"),
  ) &&
  validConversation(
    turns.map((turn) => {
      if (!turn || typeof turn !== "object") return turn;
      const { aiRequestId, aiTerminal, ...value } = turn;
      return value.model === "server"
        ? { ...value, model: "models/gemini-server" }
        : value;
    }),
  );
export async function recordRoute(request, env, userId, path) {
  if (path === "/conversations" && request.method === "GET") {
    const rows = (
      await stmt(
        env,
        "SELECT kind,data,updated_at FROM records WHERE user_id=? AND kind LIKE 'conversation:t%'",
        userId,
      ).all()
    ).results;
    return json({
      records: rows.map((row) => {
        const turns = JSON.parse(row.data);
        return {
          id: row.kind.slice(13),
          turnIds: turns.map((x) => x.id),
          updatedAt: row.updated_at,
          questions: turns
            .slice(-5)
            .map(({ id, question, answer, status }) => ({
              id,
              question: question.slice(0, 1000),
              answer: answer.slice(0, 1500),
              status,
            })),
        };
      }),
      unavailable: [],
    });
  }
  const pid = /^\/conversations\/([^/]+)$/.exec(path)?.[1];
  if (path !== "/state" && !validId(pid || "")) return null;
  const kind = path === "/state" ? "state" : "conversation:" + pid;
  const field = path === "/state" ? "state" : "turns";
  if (request.method === "GET") {
    const row = await stmt(
      env,
      "SELECT * FROM records WHERE user_id=? AND kind=?",
      userId,
      kind,
    ).first();
    return json({
      revision: row?.revision || 0,
      [field]: row ? JSON.parse(row.data) : field === "state" ? null : [],
      updatedAt: row?.updated_at || null,
    });
  }
  if (request.method !== "PUT") fail(405, "지원하지 않는 요청입니다.");
  const value = await body(request);
  if (
    !Number.isSafeInteger(value.revision) ||
    value.revision < 0 ||
    !(field === "state" ? validState(value[field]) : validTurns(value[field]))
  )
    fail(400, "저장할 기록을 확인해 주세요.");
  const result =
    value.revision === 0
      ? await stmt(
          env,
          "INSERT OR IGNORE INTO records(user_id,kind,data,updated_at) VALUES(?,?,?,?)",
          userId,
          kind,
          JSON.stringify(value[field]),
          now(),
        ).run()
      : await stmt(
          env,
          "UPDATE records SET data=?,revision=revision+1,updated_at=? WHERE user_id=? AND kind=? AND revision=?",
          JSON.stringify(value[field]),
          now(),
          userId,
          kind,
          value.revision,
        ).run();
  if (!result.meta.changes)
    fail(409, "다른 접속에서 기록이 바뀌었습니다. 백업 후 새로고침해 주세요.");
  return json({ revision: value.revision + 1 });
}

export async function importOwner(env, user) {
  if (
    !env.LEGACY_DB ||
    !env.LEGACY_OWNER_GOOGLE_SUB ||
    user.google_sub !== env.LEGACY_OWNER_GOOGLE_SUB ||
    !/^[a-f0-9]{64}$/.test(env.LEGACY_BACKUP_SHA256 || "")
  )
    fail(403, "백업과 소유자 확인이 완료된 계정만 이전할 수 있습니다.");
  if (
    await stmt(
      env,
      "SELECT source FROM legacy_imports WHERE source='personal-owner'",
    ).first()
  )
    fail(409, "이미 이전한 기록입니다.");
  if (
    await stmt(
      env,
      "SELECT kind FROM records WHERE user_id=? LIMIT 1",
      user.id,
    ).first()
  )
    fail(409, "대상 계정에 기록이 있습니다. 덮어쓰지 않고 이전을 중단합니다.");
  const state = await env.LEGACY_DB.prepare(
    "SELECT data FROM practice WHERE id='owner'",
  ).first();
  const conversations = (
    await env.LEGACY_DB.prepare(
      "SELECT id,data FROM conversations WHERE data IS NOT NULL",
    ).all()
  ).results;
  const rows = [];
  if (state?.data) {
    const value = JSON.parse(state.data);
    if (!validState(value)) fail(422, "기존 기록 형식을 확인해 주세요.");
    rows.push(["state", value]);
  }
  for (const row of conversations) {
    if (!validId(row.id)) continue;
    let turns;
    try {
      turns = await decryptSettings(
        row.data,
        env.LEGACY_HISTORY_KEY,
        `conversations/${row.id}`,
      );
    } catch {
      fail(
        422,
        "기존 대화 복호화 키를 확인해 주세요. 원본은 변경되지 않았습니다.",
      );
    }
    if (!validTurns(turns)) fail(422, "기존 대화 형식을 확인해 주세요.");
    rows.push(["conversation:" + row.id, turns]);
  }
  // A concurrent import or destination write fails this whole D1 transaction.
  await env.DB.batch([
    stmt(
      env,
      "INSERT INTO legacy_imports VALUES(?,?,?,?)",
      "personal-owner",
      user.id,
      env.LEGACY_BACKUP_SHA256,
      now(),
    ),
    ...rows.map(([kind, value]) =>
      stmt(
        env,
        "INSERT INTO records(user_id,kind,data,updated_at) VALUES(?,?,?,?)",
        user.id,
        kind,
        JSON.stringify(value),
        now(),
      ),
    ),
  ]);
  return json({ imported: rows.length });
}
