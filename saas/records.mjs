import { stmt, now, fail, json, body } from "./common.mjs";
import {
  validState,
  validConversation,
  decryptSettings,
} from "../sync/worker.js";
import { conversationEpoch } from "./ai-responses.mjs";
import { studyProblemId, validStudyScope } from "../shared/study-filters.mjs";

const validId = (id) => /^(home|t[123]-\d{2}|r\d{2}-\d{2})$/.test(id);
const validTurns = (turns, pid) =>
  Array.isArray(turns) &&
  turns.every(
    (turn) =>
      (!turn?.aiRequestId || /^[a-zA-Z0-9_-]{8,120}$/.test(turn.aiRequestId)) &&
      (turn?.aiTerminal === undefined || typeof turn.aiTerminal === "boolean") &&
      (turn?.studyScope === undefined || (pid === "home" && validStudyScope(turn.studyScope))),
  ) &&
  validConversation(
    turns.map((turn) => {
      if (!turn || typeof turn !== "object") return turn;
      const { aiRequestId, aiTerminal, aiUnavailable, studyScope, ...value } = turn;
      if (aiUnavailable !== undefined && !["deleted", "expired"].includes(aiUnavailable)) return null;
      return value.model === "server"
        ? { ...value, model: "models/gemini-server" }
        : value;
    }),
  );
export async function recordRoute(request, env, userId, path) {
  if (path === "/conversations" && request.method === "GET") {
    const search = new URL(request.url).searchParams;
    const view = search.get("view"), ids = search.get("ids")?.split(",");
    if ((view && !["index", "qa"].includes(view)) ||
        (ids && (ids.length > 200 || !ids.every(studyProblemId))))
      fail(400, "조회할 문제와 기록 종류를 확인해 주세요.");
    const scope = search.get("scope") === "all" ? "all" : "practice";
    const kinds = scope === "all"
      ? "(kind LIKE 'conversation:t%' OR kind LIKE 'conversation:r%')"
      : "kind LIKE 'conversation:t%'";
    const selected = ids ? " AND kind IN (SELECT 'conversation:' || value FROM json_each(?))" : "";
    const rows = (
      await stmt(
        env,
        "SELECT kind,data,updated_at FROM records WHERE user_id=? AND " + kinds + selected,
        userId,
        ...(ids ? [JSON.stringify(ids)] : []),
      ).all()
    ).results;
    return json({
      records: rows.map((row) => {
        const turns = JSON.parse(row.data);
        return {
          id: row.kind.slice(13),
          turnIds: turns.map((x) => x.id),
          updatedAt: row.updated_at,
          ...(view !== "index" ? {
            questions: (view === "qa" ? turns.filter((turn) => turn.status === "complete" && !!turn.answer) : turns)
              .slice(-5)
              .map(({ id, question, answer, status }) => ({
                id,
                question: question.slice(0, 1000),
                answer: answer.slice(0, 1500),
                status,
              })),
          } : {}),
        };
      }),
      unavailable: [],
    });
  }
  const pid = /^\/conversations\/([^/]+)$/.exec(path)?.[1];
  if (path !== "/state" && !validId(pid || "")) return null;
  const kind = path === "/state" ? "state" : "conversation:" + pid;
  const field = path === "/state" ? "state" : "turns";
  const epoch = field === "turns" ? await conversationEpoch(env, userId, pid) : undefined;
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
      ...(field === "turns" ? { epoch } : {}),
    });
  }
  if (request.method !== "PUT" && !(field === "turns" && request.method === "DELETE")) fail(405, "지원하지 않는 요청입니다.");
  const value = await body(request);
  const clearing = field === "turns" && request.method === "DELETE";
  if (clearing) value.turns = [];
  if (field === "turns" && value.epoch !== undefined && (!Number.isSafeInteger(value.epoch) || value.epoch < 0)) fail(400, "대화 버전을 확인해 주세요.");
  if (field === "turns" && (value.epoch ?? 0) !== epoch) {
    if (clearing && value.epoch < epoch) return json({ epoch, alreadyCleared: true });
    fail(409, "다른 접속에서 대화를 삭제했습니다. 최신 대화를 다시 불러와 주세요.");
  }
  if (
    !Number.isSafeInteger(value.revision) ||
    value.revision < 0 ||
    !(field === "state" ? validState(value[field]) : validTurns(value[field], pid))
  )
    fail(400, "저장할 기록을 확인해 주세요.");
  const result =
    value.revision === 0
      ? await stmt(
          env,
          "INSERT OR IGNORE INTO records(user_id,kind,data,updated_at) SELECT ?,?,?,? WHERE COALESCE((SELECT epoch FROM conversation_epochs WHERE user_id=? AND conversation_id=?),0)=?",
          userId,
          kind,
          JSON.stringify(value[field]),
          now(),
          userId, pid || "", epoch || 0,
        ).run()
      : await stmt(
          env,
          "UPDATE records SET data=?,revision=revision+1,updated_at=? WHERE user_id=? AND kind=? AND revision=? AND COALESCE((SELECT epoch FROM conversation_epochs WHERE user_id=? AND conversation_id=?),0)=?",
          JSON.stringify(value[field]),
          now(),
          userId,
          kind,
          value.revision,
          userId, pid || "", epoch || 0,
        ).run();
  if (!result.meta.changes)
    fail(409, "다른 접속에서 기록이 바뀌었습니다. 백업 후 새로고침해 주세요.");
  // Report the epoch of this write, not a later clear that may have committed
  // before the response. Giving old turns a newer epoch could resurrect them.
  return json({ revision: value.revision + 1, ...(field === "turns" ? { epoch: epoch + (value.turns.length ? 0 : 1) } : {}) });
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
    if (!validTurns(turns, row.id)) fail(422, "기존 대화 형식을 확인해 주세요.");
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
