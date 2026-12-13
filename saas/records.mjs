import { stmt, now, fail, json, body } from "./common.mjs";
import { validState, validConversation, validConversationId } from "./record-validation.mjs";
import { conversationEpoch } from "./ai-responses.mjs";
import { studyProblemId, validStudyScope } from "../shared/study-filters.mjs";

const validTurns = (turns, pid) =>
  Array.isArray(turns) &&
  turns.every(
    (turn) =>
      (turn?.aiRequestId === undefined || (typeof turn.aiRequestId === "string" && /^[a-zA-Z0-9_-]{8,120}$/.test(turn.aiRequestId))) &&
      (turn?.aiTerminal === undefined || typeof turn.aiTerminal === "boolean") &&
      (turn?.studyScope === undefined || (pid === "home" && validStudyScope(turn.studyScope))),
  ) &&
  validConversation(
    turns.map((turn) => {
      if (!turn || typeof turn !== "object") return turn;
      const { aiRequestId, aiTerminal, aiUnavailable, studyScope, ...value } = turn;
      if (aiUnavailable !== undefined && !["deleted", "expired"].includes(aiUnavailable)) return null;
      return value;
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
    // One saved conversation can be nearly 1 MiB. Project each transcript in
    // D1 so even an account-wide index never loads full answers in the Worker.
    const completed = view === "qa"
      ? " AND json_extract(value,'$.status')='complete' AND json_extract(value,'$.answer')<>''"
      : "";
    const excerpts = view === "index" ? "" : `,
      'questions', (SELECT json_group_array(json_object(
        'id', json_extract(value,'$.id'), 'status', json_extract(value,'$.status'),
        'question', substr(json_extract(value,'$.question'),1,1000),
        'answer', substr(json_extract(value,'$.answer'),1,1500)
      )) FROM (
        SELECT value FROM json_each(records.data) WHERE type='object'${completed}
        ORDER BY key DESC LIMIT 5
      ))`;
    const rows = (
      await stmt(
        env,
        `SELECT kind,updated_at,
          CASE WHEN json_valid(data) AND json_type(data)='array' THEN json_object(
            'turnIds', (SELECT json_group_array(
              CASE WHEN type='object' THEN json_extract(value,'$.id') END
            ) FROM json_each(records.data))
            ${excerpts}
          ) END AS summary
          FROM records WHERE user_id=? AND ${kinds}${selected}`,
        userId,
        ...(ids ? [JSON.stringify(ids)] : []),
      ).all()
    ).results;
    const records = [], unavailable = [];
    for (const row of rows) {
      const id = row.kind.slice(13);
      const summary = JSON.parse(row.summary);
      if (!summary || summary.turnIds.some(key => typeof key !== "string") ||
          summary.questions?.some(q => typeof q.question !== "string" || typeof q.answer !== "string")) {
        unavailable.push(id);
        continue;
      }
      // SQLite substr counts Unicode code points. Preserve the client limits
      // in UTF-16 units and restore the original chronological order.
      for (const q of summary.questions?.reverse() || []) {
        q.question = q.question.slice(0, 1000).replace(/[\uD800-\uDBFF]$/, "");
        q.answer = q.answer.slice(0, 1500).replace(/[\uD800-\uDBFF]$/, "");
      }
      records.push({ id, updatedAt: row.updated_at, ...summary });
    }
    return json({ records, unavailable });
  }
  const pid = /^\/conversations\/([^/]+)$/.exec(path)?.[1];
  if (path !== "/state" && !validConversationId(pid)) return null;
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
