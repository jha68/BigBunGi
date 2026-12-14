import { body, stmt, fail, json, now, sha256 } from "./common.mjs";
import { applyLearningPatch, pathKey, stable, validPath } from "../shared/learning-patch.mjs";
import { validState } from "./record-validation.mjs";

export async function importGuest(request, env, userId) {
  const { importId, revision, changes } = await body(request);
  if (typeof importId !== "string" || !/^[a-zA-Z0-9_-]{8,120}$/.test(importId) ||
      !Number.isSafeInteger(revision) || revision < 0 ||
      !Array.isArray(changes) || !changes.length || changes.length > 2000 ||
      !changes.every(change => validPath(change?.path)) ||
      new Set(changes.map(change => pathKey(change?.path))).size !== changes.length)
    fail(400, "가져올 변경 내역을 확인해 주세요.");
  const fingerprint = await sha256(JSON.stringify(stable(changes)));
  const receipt = () => stmt(env, "SELECT * FROM guest_imports WHERE user_id=? AND id=?", userId, importId).first();
  const replay = previous => {
    if (!previous) return null;
    if (previous.fingerprint !== fingerprint) fail(409, "같은 가져오기 요청의 내용이 달라졌습니다.");
    return json({ imported: true, revision: previous.revision, replayed: true });
  };
  const previous = replay(await receipt());
  if (previous) return previous;
  const row = await stmt(env, "SELECT data,revision FROM records WHERE user_id=? AND kind='state'", userId).first();
  if ((row?.revision || 0) !== revision) {
    // Another copy of this request may have committed between the two reads.
    const concurrent = replay(await receipt());
    if (concurrent) return concurrent;
    fail(409, "다른 접속에서 기록이 바뀌었습니다. 최신 기록과 비교한 뒤 다시 가져와 주세요.");
  }
  let next;
  try { next = applyLearningPatch(row ? JSON.parse(row.data) : null, changes, now() * 1000); }
  catch { fail(400, "가져올 학습 항목의 형식을 확인해 주세요."); }
  if (!validState(next)) fail(400, "가져온 학습 기록의 형식을 확인해 주세요.");
  const data = JSON.stringify(next);
  if (new TextEncoder().encode(data).length > 1024 * 1024) fail(413, "합친 학습 기록이 너무 큽니다. 일부 항목만 선택해 주세요.");
  // The receipt is inserted only for the exact revision; all writes are in one transaction.
  await env.DB.batch([
    stmt(env, `INSERT OR IGNORE INTO guest_imports(user_id,id,fingerprint,revision,applied,created_at)
      SELECT ?,?,?,?,0,? WHERE COALESCE((SELECT revision FROM records WHERE user_id=? AND kind='state'),0)=?`,
      userId, importId, fingerprint, revision + 1, now(), userId, revision),
    stmt(env, `INSERT INTO records(user_id,kind,revision,data,updated_at)
      SELECT ?,'state',?,?,? WHERE EXISTS(SELECT 1 FROM guest_imports WHERE user_id=? AND id=? AND fingerprint=? AND applied=0)
      ON CONFLICT(user_id,kind) DO UPDATE SET revision=excluded.revision,data=excluded.data,updated_at=excluded.updated_at`,
      userId, revision + 1, data, now(), userId, importId, fingerprint),
    stmt(env, "UPDATE guest_imports SET applied=1 WHERE user_id=? AND id=? AND fingerprint=? AND applied=0", userId, importId, fingerprint),
  ]);
  const saved = await receipt();
  if (!saved || saved.fingerprint !== fingerprint) fail(409, "다른 접속에서 기록이 바뀌었습니다. 최신 기록과 비교한 뒤 다시 가져와 주세요.");
  return json({ imported: true, revision: saved.revision });
}
