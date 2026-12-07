import Brand from "./Brand.jsx";
import ThemeToggle from "./ThemeToggle.jsx";
import { useRef, useState } from "react";
import { guestJournal, guestCandidates } from "./guest-journal.js";
import { equal, pathKey, patchLabel, readPatchValue } from "../../shared/learning-patch.mjs";
import { ServiceLinks } from "./ServicePages.jsx";

function preview(value, path) {
  if (!value?.exists) return "삭제 / 비어 있음";
  const item = value.value;
  let text;
  if (path[0] === "mockExam" && path[1] === "completed") {
    const count = new Set([...Object.keys(item.code || {}), ...Object.keys(item.answers || {}), ...Object.keys(item.files || {})]).size;
    text = `${new Date(item.submittedAt).toLocaleString("ko-KR")} 제출 · 작성한 문제 ${count}개${item.memo ? "\n메모: " + item.memo : ""}`;
  } else if (path[0] === "highlights") text = item.length ? item.map(mark => mark.quote).join("\n") : "강조 없음";
  else if (typeof item === "boolean") text = item ? "예" : "아니요";
  else if (path[0] === "progress" && path[2] === "at") text = new Date(item).toLocaleString("ko-KR");
  else text = typeof item === "string" ? item || "빈 내용" : JSON.stringify(item);
  return text.length > 240 ? text.slice(0,240) + "…" : text;
}
export default function GuestImport({ user, api, review, onComplete, onSkip }) {
  const [journal, setJournal] = useState(review.journal), [remote, setRemote] = useState(review.remote);
  const [selected, setSelected] = useState(() => new Set(guestCandidates(review.journal)
    .filter(entry => !equal(entry.before, entry.after)).map(entry => pathKey(entry.path))));
  const [error, setError] = useState(""), [busy, setBusy] = useState(false);
  const [completed, setCompleted] = useState(false);
  const completedBatch = useRef(null);
  const candidates = guestCandidates(journal);
  const foreign = journal.pending && journal.pending.userId !== user.id;
  const missingAttempt = entry => {
    const path = entry.path;
    if (path[0] !== "mockExam" || path[1] !== "retries" || remote.state?.mockExam?.completed?.[path[2]]?.id === path[3]) return false;
    return !candidates.some(base => base.path[0] === "mockExam" && base.path[1] === "completed" && base.path[2] === path[2] &&
      base.after.value?.id === path[3] && selected.has(pathKey(base.path)));
  };
  const missingSelected = candidates.some(entry => selected.has(pathKey(entry.path)) && missingAttempt(entry));
  async function skip() {
    setBusy(true); setError("");
    try { await onSkip(); } catch (error) { setError(error.message); }
    finally { setBusy(false); }
  }
  async function apply() {
    setBusy(true); setError("");
    let batch;
    try {
      if (completed) { await onComplete(completedBatch.current); return; }
      batch = await guestJournal.prepare(user.id, remote.revision, candidates.filter(entry => selected.has(pathKey(entry.path))));
      setJournal(await guestJournal.read());
      await api("/state/import", "POST", { importId: batch.id, revision: batch.revision,
        changes: batch.entries.map(({ path, after }) => ({ path, after })) });
      await guestJournal.acknowledge(batch);
      completedBatch.current = batch;
      setCompleted(true);
      await onComplete(batch);
    } catch (error) {
      if (error.status === 409 && batch && !error.message.startsWith("로그인 계정이 바뀌었습니다")) {
        try {
          await guestJournal.releaseConflict(batch.id);
          setJournal(await guestJournal.read());
          setRemote(await api("/state"));
          setError("계정 기록이 바뀌었습니다. 아래 최신 계정 내용과 다시 비교한 뒤 가져와 주세요.");
        } catch (refreshError) { setError(refreshError.message); }
      } else {
        if ([400, 413].includes(error.status) && batch) {
          try {
            await guestJournal.releaseConflict(batch.id);
            setJournal(await guestJournal.read());
          } catch (storageError) { setError(storageError.message); return; }
        }
        setError(error.message);
      }
    } finally { setBusy(false); }
  }
  return <main className="service-page guest-import">
    <header><Brand /><ThemeToggle /></header>
    <article><h1>이 브라우저의 변경분 가져오기</h1>
    <p>가져올 계정: <strong>{user.email}</strong></p>
    <p>선택한 항목만 비회원 내용으로 바꿉니다. 선택하지 않은 코드·노트·답안은 계정 기록을 유지합니다. 공용 기기라면 본인이 작성한 내용인지 확인해 주세요.</p>
    <p>예전 비회원 기록은 수정 이력이 없어 직접 선택해야 합니다. 진행 중인 모의시험은 비회원 브라우저에 남습니다.</p>
    {foreign ? <p role="alert">다른 계정으로 가져오던 요청이 남아 있습니다. 해당 계정으로 다시 로그인해 결과를 확인해 주세요. 이 계정에는 자동으로 반영하지 않습니다.</p> : journal.pending ?
      <p role="status">이전에 선택한 {journal.pending.entries.length}개 항목의 저장 결과를 확인합니다. 같은 요청으로 재시도하므로 중복 반영되지 않습니다.</p> :
      <div className="guest-import-list">{candidates.map(entry => {
        const key = pathKey(entry.path);
        return <section key={key} className="service-notice">
          <label className="service-check"><input type="checkbox" checked={selected.has(key)} disabled={busy}
            onChange={event => setSelected(previous => { const next = new Set(previous); if (event.target.checked) next.add(key); else next.delete(key); return next; })} />
            {patchLabel(entry.path)}{equal(entry.before, entry.after) ? " · 이전 기록" : " · 수정됨"}</label>
          {entry.path[0] === "mockExam" && entry.path[1] === "completed" && <p>선택하면 해당 회차의 제출 기록을 바꿉니다. 재풀이 항목은 별도로 선택합니다.</p>}
          {missingAttempt(entry) && <p>이 재풀이의 응시 기록이 계정과 다릅니다. 가져오려면 같은 회차의 ‘완료한 모의시험’도 선택해 주세요.</p>}
          <div className="guest-import-values"><div><strong>현재 계정</strong><pre>{preview(readPatchValue(remote.state || {}, entry.path), entry.path)}</pre></div>
            <div><strong>비회원 변경</strong><pre>{preview(entry.after, entry.path)}</pre></div></div>
        </section>;
      })}</div>}
    {error && <p role="alert" className="service-error">{error}</p>}
    <div className="service-actions"><button className="service-primary" disabled={busy || foreign || (!journal.pending && (!selected.size || missingSelected))} onClick={apply}>
      {busy ? "가져오는 중…" : completed ? "계정 기록 다시 불러오기" : journal.pending ? "이전 가져오기 결과 확인" : `선택한 ${selected.size}개 항목 가져오기`}</button>
      <button disabled={busy} onClick={skip}>이번에는 건너뛰기</button></div>
    <p>건너뛰거나 선택하지 않은 항목은 다음 로그인에서 다시 확인할 수 있습니다. 가져온 뒤에도 비회원 원본은 이 브라우저에 남습니다.</p>
    </article>
    <footer><ServiceLinks /></footer>
  </main>;
}
