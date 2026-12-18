import { useEffect, useRef, useState } from "react";
import {
  Bot,
  ChevronDown,
  ChevronUp,
  SquareTerminal,
  Maximize2,
  Minimize2,
  RotateCcw,
  Send,
  Sparkles,
  Square,
  Trash2,
  XCircle,
} from "lucide-react";
import { LoginLink } from "./ServicePages.jsx";
import { Markdown as Answer } from "./LazyMarkdown.jsx";
import { useTutor } from "./AIProvider.jsx";
import { downloadJson } from "./download.js";
import { STUDY_PROMPTS } from "./study-context.js";
import { studyFilterLabels } from "../../shared/study-filters.mjs";
import { MAX_QUESTION_CHARS } from "../../shared/ai-limits.mjs";
import StudyFilters from "./StudyFilters.jsx";
import "./ai-tutor.css";

function ConversationTurn({ turn, isStudy, busy, ready, submit }) {
  return (
    <div className="gemini-turn">
      <div className="gemini-question">
        <p>{turn.question}</p>
        <small>
          {turn.studyScope ? (
            [
              ...studyFilterLabels(turn.studyScope.selection.filters),
              `문제 ${turn.studyScope.ids.length}개`,
            ].join(" · ")
          ) : isStudy ? (
            "전체 학습 기록 참고"
          ) : (
            <>문제 + 코드 {turn.contextLines}줄</>
          )}
          {turn.withExecution ? " + 실행 결과" : ""}
        </small>
      </div>
      <div className="gemini-answer">
        <span className="gemini-answer-label">
          <Sparkles size={12} />
          {turn.studyScope ? (turn.aiRequestId ? "GPT-6 Luna" : "학습 기록") : "BigBunGi AI"}
          {turn.status === "pending" && (
            <span>
              <SquareTerminal size={11} className="loading-prompt" />
              답변 작성 중…
            </span>
          )}
        </span>
        {turn.answer && <Answer text={turn.answer} />}
        {turn.truncated && (
          <p className="gemini-limit">
            답변 길이 제한에 도달했습니다. 이어서 설명해 달라고 질문해 보세요.
          </p>
        )}
        {turn.error && (
          <div className="gemini-error" role="alert">
            <XCircle size={14} />
            <span>{turn.error}</span>
            <button
              disabled={busy || !ready || !!turn.aiUnavailable}
              onClick={() => submit(turn.question, turn.id)}
            >
              <RotateCcw size={12} />
              다시 시도
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

export function AITutor({
  problem,
  code,
  result,
  hidden,
  expanded = false,
  onExpandedChange,
  studyData,
  examReview,
}) {
  const tutor = useTutor();
  const isStudy = !!studyData;
  const worksWithCloudflare = tutor.features?.practiceAiProvider === "workers-ai";
  const scopedStudy =
    isStudy && (worksWithCloudflare || !tutor.features?.ai || Boolean(tutor.features.homeAI));
  const [studyFilters, setStudyFilters] = useState({}),
    [studyConflict, setStudyConflict] = useState(null);
  const [contextOpen, setContextOpen] = useState(false);
  const [includeExecution, setIncludeExecution] = useState(true),
    [formError, setFormError] = useState("");
  const followLatest = useRef(true);
  const messages = useRef(null),
    input = useRef(null);
  const currentTurns = tutor.conversationStates[problem.id]?.turns || [],
    draft = tutor.drafts[problem.id] || "";
  const ready = scopedStudy ? Boolean(tutor.user && tutor.features?.homeAI) : tutor.aiReady;
  const exhausted = ready && tutor.exhausted;
  const canAsk = ready && (scopedStudy || !exhausted);
  const aiUnavailable = !(scopedStudy ? tutor.features?.homeAI : tutor.features?.ai);
  const conversation = tutor.conversationStates[problem.id] || {
    state: "loading",
  };
  const historyReady = tutor.historyStore.ready(problem.id);
  const busy = Boolean(tutor.pending);
  useEffect(() => {
    tutor.historyStore.load(problem.id);
  }, [problem.id, tutor.historyStore]);
  useEffect(() => {
    followLatest.current = true;
  }, [problem.id, hidden]);
  useEffect(() => {
    if (!hidden && messages.current && followLatest.current)
      messages.current.scrollTop = messages.current.scrollHeight;
  }, [currentTurns, hidden]);
  useEffect(() => {
    if (!expanded || hidden) return;
    const collapse = (event) => {
      if (event.key === "Escape" && !event.isComposing && !event.defaultPrevented) {
        event.preventDefault();
        onExpandedChange?.(false);
      }
    };
    document.addEventListener("keydown", collapse);
    return () => document.removeEventListener("keydown", collapse);
  }, [expanded, hidden, onExpandedChange]);
  if (hidden) return null;
  async function submit(question = draft, retryId, options = {}) {
    setFormError("");
    setStudyConflict(null);
    if (options.epoch !== undefined && options.epoch !== tutor.historyStore.epoch(problem.id)) {
      setFormError("대화가 변경되었습니다. 최신 기록을 확인한 뒤 다시 질문해 주세요.");
      return;
    }
    followLatest.current = true;
    const outcome = await tutor.send({
      problem,
      code,
      result,
      question,
      includeExecution,
      retryId,
      studyData,
      ...(scopedStudy
        ? { studyFilters, studyShortcut: options.shortcut, confirmedStudy: options.selection }
        : {}),
      examReview,
    });
    if (typeof outcome === "string") setFormError(outcome);
    else if (outcome?.conflict) setStudyConflict({ ...outcome.conflict, question, retryId });
  }
  const setDraft = (value) => {
    setStudyConflict(null);
    tutor.setDrafts((previous) => ({ ...previous, [problem.id]: value }));
  };
  const selectedLabels = (selection) =>
    studyFilterLabels(
      Object.fromEntries(studyConflict.fields.map((key) => [key, selection.filters[key]])),
      Object.fromEntries(studyData.catalog.map(({ id, title }) => [id, title])),
    ).join(" · ") || "제한 없음";
  return (
    <section className="gemini-panel" aria-label="AI 튜터">
      <div className="gemini-heading">
        <span className="gemini-avatar">
          <Sparkles size={17} />
        </span>
        <div>
          <h2>{isStudy ? "전체 학습 AI" : "AI 튜터"}</h2>
          <small className="gemini-selected-model">
            {ready ? tutor.balance : "질문·노트 생성 완료 시 1회 사용"}
          </small>
        </div>
        <span className={`gemini-status ${ready ? "ready" : ""}`}>
          {aiUnavailable ? "준비 중" : exhausted ? "한도 도달" : ready ? "연결됨" : "로그인 필요"}
        </span>
        {!isStudy && (
          <button
            className="gemini-expand-toggle"
            aria-label={expanded ? "AI 대화 축소" : "AI 대화 확대"}
            title={expanded ? "대화 축소 (Esc)" : "문제 패널 전체로 대화 확대"}
            aria-expanded={expanded}
            aria-controls={`gemini-messages-${problem.id}`}
            onClick={() => onExpandedChange?.(!expanded)}
          >
            {expanded ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
          </button>
        )}
        <button
          aria-label={isStudy ? "홈 AI 대화 지우기" : "이 문제의 AI 대화 지우기"}
          title={isStudy ? "홈 AI 대화 지우기" : "이 문제의 대화 지우기"}
          disabled={busy || !currentTurns.length}
          onClick={() => {
            if (
              confirm(
                isStudy
                  ? "홈 AI 대화와 재시도용 답변 사본을 지울까요? 문제별 대화와 별도로 저장한 노트는 유지됩니다."
                  : "이 문제의 AI 대화와 재시도용 답변 사본을 지울까요? 별도로 저장한 노트는 유지됩니다.",
              )
            )
              tutor.clear(problem.id);
          }}
        >
          <Trash2 size={14} />
        </button>
      </div>
      <div className="tutor-options">
        {aiUnavailable ? (
          <p className="gemini-persistence">
            {scopedStudy
              ? "홈 AI 연결을 준비 중입니다. 학습 기록은 아래 버튼으로 바로 조회할 수 있습니다."
              : "AI 질문과 노트 생성은 준비 중입니다. 잔여 횟수는 보존됩니다. 문제 풀이와 수동 노트는 무료로 이용할 수 있습니다."}
          </p>
        ) : (
          !ready && (
            <p className="gemini-persistence">
              <LoginLink>Google 로그인</LoginLink>
              <span>무료 베타 · {tutor.balance}</span>
            </p>
          )
        )}
        {!scopedStudy && (
          <div className="gemini-context-bar">
            <button aria-expanded={contextOpen} onClick={() => setContextOpen((value) => !value)}>
              <span className="context-dot" />
              {isStudy ? (
                "전체 문제의 질문 기록 · 노트 · 형광펜 참고"
              ) : examReview ? (
                "제출한 코드 · 기준 풀이 · 채점 결과 첨부"
              ) : (
                <>현재 문제 + 최신 코드 {code.split("\n").length}줄 첨부</>
              )}
              {contextOpen ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
            </button>
          </div>
        )}
        {!scopedStudy && contextOpen && (
          <div className="gemini-context-detail">
            <strong>{problem.title}</strong>
            <p>
              {isStudy
                ? "전송할 때마다 최신 노트·강조 내용과 저장된 문제별 질문 이력을 조회합니다. 전체 코드는 보내지 않습니다."
                : examReview
                  ? "문제 조건 · 데이터 열 설명 · 제출한 코드 · 이 문항의 기준 풀이와 채점 결과"
                  : "수행 조건 · 변수 설명 · 데이터 미리보기 · 현재 코드"}
            </p>
            {!isStudy && !examReview && (
              <>
                <label>
                  <input
                    type="checkbox"
                    checked={includeExecution}
                    onChange={(e) => setIncludeExecution(e.target.checked)}
                  />
                  최근 실행 결과·오류도 첨부
                  {result && result.code !== code && <em>이전 코드의 실행 결과</em>}
                </label>
                <small>
                  완료된 최근 대화 최대 6개를 함께 보냅니다. 길면 오래된 대화부터 제외합니다. 전체 CSV와
                  기준 풀이·정답 키는 보내지 않습니다.
                </small>
              </>
            )}
          </div>
        )}
        {scopedStudy && (
          <StudyFilters
            filters={studyFilters}
            catalog={studyData.catalog}
            loadMock={studyData.loadMock}
            disabled={busy || !historyReady}
            onChange={(filters) => {
              setStudyFilters(filters);
              setStudyConflict(null);
              setFormError("");
            }}
            onShortcut={(label, shortcut) => submit(label, undefined, { shortcut })}
          />
        )}
      </div>
      <div
        className="gemini-messages"
        id={`gemini-messages-${problem.id}`}
        ref={messages}
        onScroll={({ currentTarget }) => {
          followLatest.current =
            currentTarget.scrollHeight - currentTarget.scrollTop - currentTarget.clientHeight < 48;
        }}
        role="log"
        aria-label={isStudy ? "전체 학습 AI 대화" : "이 문제의 AI 대화"}
        aria-live="polite"
      >
        {!currentTurns.length && (
          <div className="gemini-empty">
            <Bot size={27} />
            <strong>{isStudy ? "학습 기록을 함께 정리해 볼까요?" : "어디에서 막혔나요?"}</strong>
            <p>
              {scopedStudy
                ? "질문을 쓰거나 참고 범위를 고르세요."
                : isStudy
                  ? "문제별 AI 질문 이력과 노트,"
                  : "질문할 때마다 지금 작성한 코드와"}
              {!scopedStudy && (
                <>
                  <br />
                  {isStudy
                    ? "형광펜으로 강조한 내용을 참고합니다."
                    : "현재 문제를 함께 읽고 답해 드려요."}
                </>
              )}
            </p>
            <div>
              {!exhausted && (scopedStudy
                ? ready
                  ? ["1유형 형광펜의 공통점을 정리해 줘", "다시 풀기로 표시한 문제의 노트를 요약해 줘"]
                  : []
                : isStudy
                  ? STUDY_PROMPTS
                  : [
                      "정답 말고 다음 단계 힌트만 줘",
                      "내 코드의 오류 원인을 알려줘",
                      "문제 조건을 놓친 부분이 있어?",
                    ]
              ).map((question) => (
                <button
                  key={question}
                  disabled={scopedStudy && busy}
                  onClick={() => {
                    setDraft(question);
                    input.current?.focus();
                  }}
                >
                  {question}
                </button>
              ))}
            </div>
          </div>
        )}
        {currentTurns.map((turn) => (
          <ConversationTurn
            key={turn.id}
            turn={turn}
            isStudy={isStudy}
            busy={busy}
            ready={ready && (!exhausted || !turn.aiTerminal)}
            submit={submit}
          />
        ))}
      </div>
      <form
        className="gemini-composer"
        onSubmit={(event) => {
          event.preventDefault();
          if (canAsk && historyReady && !busy && !studyConflict) submit();
        }}
      >
        {isStudy && tutor.studyCoverage && <p className="gemini-study-coverage">{tutor.studyCoverage}</p>}
        {scopedStudy && tutor.pending?.routing && tutor.pending.pid === problem.id && (
          <p className="gemini-study-coverage" role="status">
            질문의 참고 범위를 확인하는 중…
          </p>
        )}
        {studyConflict && (
          <div className="study-conflict" role="group" aria-label="참고 범위 확인">
            <strong>선택한 필터와 질문의 참고 범위가 달라요.</strong>
            <p>
              현재 필터 <b>{selectedLabels(studyConflict.keep)}</b>
            </p>
            <p>
              질문에서 찾은 범위 <b>{selectedLabels(studyConflict.replace)}</b>
            </p>
            <div>
              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  submit(studyConflict.question, studyConflict.retryId, {
                    selection: studyConflict.keep,
                    epoch: studyConflict.epoch,
                  })
                }
              >
                현재 필터 사용
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  submit(studyConflict.question, studyConflict.retryId, {
                    selection: studyConflict.replace,
                    epoch: studyConflict.epoch,
                  })
                }
              >
                이번 질문만 변경
              </button>
              <button type="button" disabled={busy} onClick={() => setStudyConflict(null)}>
                취소
              </button>
            </div>
          </div>
        )}
        {tutor.historyEnabled && (
          <div className={`gemini-history-status ${conversation.state}`} role="status">
            <span>
              {
                {
                  loading: "AI 대화 불러오는 중…",
                  saving: "AI 대화 저장 중…",
                  saved: "AI 대화 저장됨",
                  error: "AI 대화 저장·복원 실패",
                  conflict: "다른 기기와 AI 대화 충돌",
                }[conversation.state]
              }
            </span>
            {conversation.error && <span className="gemini-form-error">{conversation.error}</span>}
            {["error", "conflict"].includes(conversation.state) && (
              <>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => tutor.historyStore.retry(problem.id)}
                >
                  {conversation.state === "conflict" ? "현재 변경 다시 저장" : "대화 저장·복원 재시도"}
                </button>
                {conversation.state === "conflict" && (
                  <small>
                    다른 기기의 새 대화와 현재 변경을 합칩니다. 대화 지우기를 눌렀다면 삭제를 다시
                    적용합니다.
                  </small>
                )}
                {!!currentTurns.length && (
                  <button
                    type="button"
                    onClick={() => {
                      downloadJson(`${problem.id}-ai-history.json`, {
                        problem: problem.id,
                        turns: currentTurns,
                      });
                    }}
                  >
                    현재 대화 내려받기
                  </button>
                )}
              </>
            )}
          </div>
        )}
        {busy && tutor.pending.kind === "note" && (
          <p className="gemini-other-pending" role="status">
            복습 노트를 생성 중입니다. 완료 후 질문하거나 생성을 중지해 주세요.
          </p>
        )}
        {busy && tutor.pending.kind !== "note" && tutor.pending.pid !== problem.id && (
          <p className="gemini-other-pending">
            다른 문제의 답변을 작성 중입니다. 기다리거나 중지해 주세요.
          </p>
        )}
        {formError && (
          <p className="gemini-form-error" role="alert">
            {formError}
          </p>
        )}
        {exhausted && (
          <p className="gemini-other-pending" role="status">
            무료 AI 횟수를 모두 사용했습니다.{" "}
            {scopedStudy ? "학습 기록은 계속 조회할 수 있습니다." : "기존 대화와 노트는 계속 볼 수 있습니다."}
          </p>
        )}
        <div className="gemini-input-wrap">
          <textarea
            ref={input}
            aria-label="AI에게 질문"
            disabled={aiUnavailable || (exhausted && !scopedStudy) || (scopedStudy && busy)}
            rows={2}
            maxLength={MAX_QUESTION_CHARS}
            placeholder={
              exhausted
                ? scopedStudy
                  ? "예: 다시 풀기 목록 보여 줘"
                  : "AI 이용 한도에 도달했습니다."
                : ready
                  ? isStudy
                    ? "학습 기록·노트·강조한 내용에 대해 질문하세요…"
                    : "현재 문제나 코드에 대해 질문하세요…"
                  : aiUnavailable
                    ? "AI 서비스를 준비 중입니다…"
                    : "Google 로그인 후 질문을 보내세요…"
            }
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => {
              if (
                event.key === "Enter" &&
                !event.shiftKey &&
                !event.nativeEvent.isComposing &&
                event.nativeEvent.keyCode !== 229
              ) {
                event.preventDefault();
                if (canAsk && historyReady && !busy && !studyConflict) submit();
              }
            }}
          />
          {busy ? (
            <button
              type="button"
              className="gemini-stop"
              aria-label="AI 응답 중지"
              onClick={tutor.cancel}
            >
              <Square size={14} />
            </button>
          ) : (
            <button
              type="submit"
              aria-label="AI 질문 보내기"
              disabled={!canAsk || !historyReady || !draft.trim() || !!studyConflict}
            >
              <Send size={15} />
            </button>
          )}
        </div>
        <div className="gemini-composer-note">
          <span>
            {aiUnavailable
              ? "AI 기능은 아직 연결되지 않았습니다."
              : scopedStudy
                ? "답변을 생성할 때만 질문과 참고 자료를 OpenAI로 전송합니다."
                : worksWithCloudflare
                  ? "질문·첨부 내용은 Cloudflare Workers AI로 전송됩니다."
                  : "질문·첨부 내용은 Google Gemini로 전송됩니다."}
          </span>
          <span>Enter 전송 · Shift+Enter 줄바꿈</span>
        </div>
      </form>
    </section>
  );
}
