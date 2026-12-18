import { Sparkles, SquareTerminal } from "lucide-react";
import { storedNoteRequestKey } from "./saas-client.js";
import { LoginLink } from "./ServicePages.jsx";
import { Markdown as Answer } from "./LazyMarkdown.jsx";
import { MAX_NOTE_INSTRUCTION_CHARS } from "../../shared/ai-limits.mjs";
import { useTutor } from "./AIProvider.jsx";

function hasNoteRequest(accountId, pid) {
  try {
    return Boolean(sessionStorage.getItem(storedNoteRequestKey(accountId, pid)));
  } catch {
    return false;
  }
}

export function AINoteGenerator({ problem, onAppend, onOpenAI }) {
  const tutor = useTutor();
  const generation = tutor.noteGenerations[problem.id];
  const instructions = tutor.noteInstructions[problem.id] || "";
  const count = (tutor.conversationStates[problem.id]?.turns || []).filter(
    (turn) => turn.answer && !turn.error,
  ).length;
  const ready = tutor.aiReady;
  const exhausted = ready && tutor.exhausted;
  // A lost response can be recovered even after the last available use.
  const recoverable = exhausted && hasNoteRequest(tutor.user.id, problem.id);
  const busy = !!tutor.pending;
  const generating = tutor.pending?.kind === "note" && tutor.pending.pid === problem.id;
  return (
    <section className="note-ai" aria-label="AI 복습 노트">
      <div className="note-ai-heading">
        <strong>
          <Sparkles size={14} /> AI 복습 노트
        </strong>
        <button
          className="note-ai-generate"
          disabled={!ready || !count || busy || (exhausted && !recoverable) || !tutor.historyStore.ready(problem.id)}
          onClick={() => tutor.generateNote({ problem, instructions })}
        >
          {generating ? <SquareTerminal size={13} className="loading-prompt" /> : <Sparkles size={13} />}
          {generating ? "노트 생성 중…" : recoverable ? "이전 노트 응답 확인" : "AI 대화로 노트 생성"}
        </button>
      </div>
      <p>
        이 문제의 질문·답변 {count}개를 질문 한 줄·답변 한 문장과 핵심 코드 1~3줄로 짧게 요약합니다. 추가
        요청이 있으면 함께 반영합니다.
      </p>
      <label className="note-ai-instructions" htmlFor={`note-instructions-${problem.id}`}>
        노트 생성 요청 (선택사항)
        <textarea
          id={`note-instructions-${problem.id}`}
          rows={2}
          maxLength={MAX_NOTE_INSTRUCTION_CHARS}
          placeholder="예: Z-score 공식과 ddof의 차이를 포함해 줘."
          value={instructions}
          onChange={(event) =>
            tutor.setNoteInstructions((previous) => ({
              ...previous,
              [problem.id]: event.target.value,
            }))
          }
        />
      </label>
      {!tutor.features?.ai ? (
        <small>AI 노트 생성은 준비 중입니다. 수동 노트는 계속 작성할 수 있습니다.</small>
      ) : exhausted ? (
        <small>무료 AI 횟수를 모두 사용했습니다. 수동 노트는 계속 작성할 수 있습니다.</small>
      ) : ready ? (
        <small>
          문답과 요청을 {tutor.features.practiceAiProvider === "workers-ai" ? "Cloudflare Workers AI" : "Google Gemini"}로 전송합니다.
          <br />
          생성 완료 시 AI 1회 사용 · {tutor.balance}
        </small>
      ) : (
        <>
          <LoginLink className="note-ai-link">Google 로그인 후 AI 이용하기</LoginLink>
          <small>무료 베타 · {tutor.balance}</small>
        </>
      )}
      {ready && !exhausted && !count && (
        <button className="note-ai-link" onClick={onOpenAI}>
          이 문제에 대해 AI에 질문하기
        </button>
      )}
      {busy && !generating && <p role="status">다른 AI 요청이 끝난 뒤 생성할 수 있습니다.</p>}
      {generating && (
        <button className="note-ai-link" onClick={tutor.cancel}>
          노트 생성 중지
        </button>
      )}
      {generation?.error && (
        <p className="gemini-form-error gemini-api-error" role="alert">
          {generation.error}
        </p>
      )}
      {generation?.text && (
        <div className="note-ai-preview">
          <strong>생성된 노트 미리보기 · {generation.model}</strong>
          <Answer text={generation.text} />
          {generation.truncated && (
            <p className="gemini-limit">길이 제한으로 일부 내용이 생략됐을 수 있습니다.</p>
          )}
          <div className="note-ai-actions">
            <button
              disabled={generating}
              onClick={() => {
                onAppend(generation.text);
                tutor.clearNote(problem.id);
              }}
            >
              내 노트에 추가
            </button>
            <button disabled={generating} onClick={() => tutor.clearNote(problem.id)}>
              미리보기 버리기
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
