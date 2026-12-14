import React, {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  Bot,
  Check,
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
import { Markdown as Answer } from "./LearningTools.jsx";
import { makeContext } from "./ai-prompts.js";
import { createConversationStore } from "./conversation-store.js";
import "./ai-tutor.css";
import { makeStudyContext, STUDY_PROMPTS } from "./study-context.js";
import { STUDY_SHORTCUTS, loadStudyEvidence, renderStudyRecords } from "./scoped-study.js";
import { resolveStudyFilters, studyFilterLabels } from "../../shared/study-filters.mjs";
import StudyFilters from "./StudyFilters.jsx";
import { MAX_CONVERSATION_TURNS } from "../../shared/ai-limits.mjs";

const TutorContext = createContext(null);

export function AIProvider({ children, registerBeforeLogout, account }) {
  const { user, api, features, serverAI } = account;
  const accountId = user?.id;
  const accountApi = user ? api : null;
  const aiReady = Boolean(user && features?.ai);
  const [turns, setTurns] = useState({}),
    [drafts, setDrafts] = useState({});
  const [conversationStates, setConversationStates] = useState({});
  const historyStore = useMemo(
    () => createConversationStore(accountApi, (pid, record) => {
      setTurns((previous) => ({ ...previous, [pid]: record.turns }));
      setConversationStates((previous) => ({ ...previous, [pid]: record }));
    }, 2000, (pid, epoch) => {
      try {
        localStorage.setItem("bigbungi.saas.conversation-event", JSON.stringify({
          account: accountId, pid, epoch, nonce: crypto.randomUUID(),
        }));
      } catch { /* Server deletion is already confirmed. */ }
    }),
    [accountApi, accountId],
  );
  useEffect(() => {
    if (!accountId) return;
    const cleared = (event) => {
      if (event.key !== "bigbungi.saas.conversation-event") return;
      try {
        const value = JSON.parse(event.newValue);
        if (value.account === accountId) historyStore.retry(value.pid);
      } catch { /* Unrelated storage. */ }
    };
    window.addEventListener("storage", cleared);
    return () => window.removeEventListener("storage", cleared);
  }, [historyStore, accountId]);
  const [pending, setPending] = useState(null);
  const [studyCoverage, setStudyCoverage] = useState("");
  const [noteGenerations, setNoteGenerations] = useState({});
  const [noteInstructions, setNoteInstructions] = useState({});
  const request = useRef(null), requestDone = useRef(null);
  useEffect(() => () => request.current?.abort(), []);
  useEffect(() => {
    historyStore.start();
    const warn = (event) => {
      if (historyStore.hasUnsaved()) {
        event.preventDefault();
        event.returnValue = "";
      }
    };
    window.addEventListener("beforeunload", warn);
    return () => {
      window.removeEventListener("beforeunload", warn);
      historyStore.stop();
    };
  }, [historyStore]);
  useEffect(
    () =>
      registerBeforeLogout?.(async () => {
        request.current?.abort();
        if (requestDone.current) await requestDone.current.catch(() => {});
        return historyStore.flushAll();
      }, {
        snapshot: () => historyStore.snapshots(),
        discard: () => { request.current?.abort(); historyStore.stop(); },
      }),
    [historyStore, registerBeforeLogout],
  );
  async function requestAI(params) {
    const promise = serverAI(params);
    requestDone.current = promise;
    try {
      return await promise;
    } finally {
      if (requestDone.current === promise) requestDone.current = null;
    }
  }
  function updateTurn(pid, id, change) {
    historyStore.update(
      pid,
      (current) =>
        current.some(turn => turn.id === id)
          ? current.map((turn) => (turn.id === id ? { ...turn, ...change } : turn)) : current,
      Boolean(change.status),
    );
  }
  async function send({
    problem,
    code,
    result,
    question,
    includeExecution,
    retryId,
    studyData,
    studyFilters,
    studyShortcut,
    confirmedStudy,
    examReview,
  }) {
    const scopedStudy = !!studyData && studyFilters !== undefined;
    if (request.current || (!scopedStudy && !aiReady)) return;
    const previousTurn = retryId && turns[problem.id]?.find((turn) => turn.id === retryId);
    const savedSelection = previousTurn?.studyScope?.selection;
    if (scopedStudy && !studyShortcut && !features?.homeAI &&
        (savedSelection?.action ?? confirmedStudy?.action ?? "answer") === "answer")
      return "홈 AI 연결을 확인한 뒤 질문해 주세요.";
    if (!historyStore.ready(problem.id))
      return "AI 대화 저장·복원이 완료된 뒤 다시 보내 주세요.";
    if (!retryId && turns[problem.id]?.length >= MAX_CONVERSATION_TURNS)
      return `대화가 ${MAX_CONVERSATION_TURNS}개에 도달했습니다. 내 프로필의 계정 관리에서 기록을 백업한 뒤 이 대화를 지우면 새 질문을 보낼 수 있습니다.`;
    let context;
    try {
      context = makeContext(problem, code, result, includeExecution, examReview);
    } catch (error) {
      return error.message;
    }
    if (!question.trim()) return "질문을 입력해 주세요.";
    if (question.length > 4000) return "질문은 4,000자 이내로 입력해 주세요.";
    const pid = problem.id,
      id =
        retryId ||
        globalThis.crypto?.randomUUID?.() ||
        `turn-${Date.now()}-${Math.random().toString(36).slice(2)}`,
      controller = new AbortController();
    const history = (turns[pid] || []).filter(
      (turn) => turn.id !== retryId && turn.answer && !turn.error,
    );
    const turn = {
      id,
      question: question.trim(),
      status: "pending",
      answer: "",
      error: "",
      model: "server",
      contextLines: code.split("\n").length,
      withExecution: !!context.lastExecution,
      at: new Date().toISOString(),
      ...(!scopedStudy ? { aiRequestId: retryId && !previousTurn?.aiTerminal ? (previousTurn?.aiRequestId || id) : crypto.randomUUID(), aiTerminal: false } : {}),
    };
    let recorded = false;
    const epoch = historyStore.epoch(pid);
    const recordTurn = () => {
      if (retryId) updateTurn(pid, id, turn);
      else {
        historyStore.update(pid, (current) => [...current, turn], true);
        setDrafts((previous) => ({ ...previous, [pid]: "" }));
      }
      recorded = true;
    };
    if (!scopedStudy) recordTurn();
    request.current = controller;
    setPending({ pid, id, routing: scopedStudy && !studyShortcut && !confirmedStudy && !savedSelection });
    try {
      if (scopedStudy) {
        setStudyCoverage("");
        let selection = confirmedStudy || savedSelection;
        if (!selection) {
          const proposed = studyShortcut || await accountApi("/ai/study/route", "POST", {
            question: turn.question,
          }, { signal: controller.signal });
          controller.signal.throwIfAborted();
          if (proposed.action === "clarify") return "찾을 목록이나 요약할 기록을 질문에 적어 주세요.";
          const previous = proposed.followUp ? history.findLast((entry) => entry.studyScope)?.studyScope : undefined;
          const base = {
            ...proposed,
            ...(previous && !proposed.filters.problemIds ? { previousIds: previous.ids } : {}),
          };
          delete base.followUp;
          const requested = { ...proposed.filters };
          if (previous?.selection.filters.sources && !requested.sources && !studyFilters.sources)
            requested.sources = previous.selection.filters.sources;
          const resolution = resolveStudyFilters(studyFilters, requested);
          if (resolution.changes.length) return {
            conflict: {
              keep: { ...base, filters: resolution.keep },
              replace: { ...base, filters: resolution.requested },
              fields: resolution.changes,
              epoch,
            },
          };
          selection = { ...base, filters: resolution.keep };
        }
        if (selection.action !== "list" && !selection.filters.sources)
          selection = { ...selection, filters: { ...selection.filters, sources: ["notes"] } };
        setPending({ pid, id });
        const evidence = await loadStudyEvidence(studyData, { ...selection, question: turn.question }, {
          api: accountApi, snapshots: historyStore.snapshots, signal: controller.signal,
        });
        controller.signal.throwIfAborted();
        if (epoch !== historyStore.epoch(pid) || !historyStore.ready(pid))
          return "대화가 변경되었습니다. 최신 대화를 확인한 뒤 다시 보내 주세요.";
        turn.studyScope = { selection, ids: evidence.problems.map(({ id }) => id) };
        setStudyCoverage([`참고한 문제 ${evidence.problems.length}개`, ...studyFilterLabels(selection.filters), ...evidence.limitations].join(" · "));
        if (selection.action !== "answer" || !evidence.documents.length) {
          turn.answer = renderStudyRecords(selection.action, evidence);
          turn.status = "complete";
          recordTurn();
          return;
        }
        if (!features?.homeAI) return "홈 AI 연결을 확인한 뒤 질문해 주세요.";
        turn.aiRequestId = previousTurn?.aiRequestId && !previousTurn.aiTerminal ? previousTurn.aiRequestId : crypto.randomUUID();
        turn.aiTerminal = false;
        context = { documents: evidence.documents, whole: !!selection.whole };
        recordTurn();
      } else if (studyData) {
        let records = null,
          loadError = "";
        let currentData = {
          ...studyData,
          serverEnabled: !!accountApi,
          noteSource: "current-browser",
        };
        if (accountApi) {
          const [historyResult, stateResult] = await Promise.allSettled([
            accountApi("/conversations"),
            accountApi("/state"),
          ]);
          if (historyResult.status === "fulfilled")
            records = historyResult.value;
          else loadError = historyResult.reason.message;
          if (
            stateResult.status === "fulfilled" &&
            stateResult.value.state &&
            studyData.syncStatus === "saved"
          ) {
            const saved = stateResult.value.state;
            currentData = {
              ...currentData,
              notes: saved.notes || {},
              highlights: saved.highlights || {},
              progress: saved.progress || {},
              noteSource: "server",
            };
          } else if (stateResult.status === "rejected") {
            currentData.notesLoadError = stateResult.reason.message;
          }
        }
        controller.signal.throwIfAborted();
        context = makeStudyContext(
          currentData,
          records,
          historyStore.snapshots(),
          question,
          loadError,
        );
        const coverage = context.coverage;
        setStudyCoverage(
          `${coverage.totalProblems}문제의 노트·강조·질문 이력을 참고합니다.${coverage.truncated.length ? " 일부 긴 내용은 길이 제한으로 생략됐습니다." : ""}${coverage.loadError || coverage.unavailable.length ? " 일부 질문 이력을 불러오지 못해 이력 조회 범위가 제한됩니다." : ""}${coverage.notesLoadError ? " 노트는 현재 브라우저에 남아 있는 기록을 사용합니다." : ""}`,
        );
      }
      const response = await requestAI({
        task: scopedStudy ? "study-filtered" : studyData ? "study" : "chat",
        requestId: turn.aiRequestId || id,
        conversationId: pid,
        epoch: historyStore.epoch(pid),
        context,
        question,
        history: scopedStudy ? [] : history,
        signal: controller.signal,
        onText: (answer) => updateTurn(pid, id, { answer }),
      });
      updateTurn(pid, id, {
        answer: response.text,
        truncated: response.truncated,
        status: "complete",
      });
    } catch (error) {
      const message =
        error.name === "AbortError"
          ? "응답 생성을 중지했습니다."
          : error instanceof TypeError
            ? `${error.name}: ${error.message}`
            : error.message;
      if (!recorded) return message;
      updateTurn(pid, id, {
        error: message, status: "error", aiTerminal: Boolean(error.terminal),
        ...(error.unavailable ? { aiUnavailable: error.unavailable } : {}),
      });
    } finally {
      if (request.current === controller) {
        request.current = null;
        setPending(null);
      }
    }
  }
  async function generateNote({ problem, instructions = "" }) {
    if (request.current || !aiReady) return;
    if (!historyStore.ready(problem.id)) return;
    const pid = problem.id;
    const controller = new AbortController();
    const update = (change) =>
      setNoteGenerations((previous) => ({
        ...previous,
        [pid]: { ...previous[pid], ...change },
      }));
    request.current = controller;
    setPending({ pid, kind: "note" });
    update({ status: "pending", error: "" });
    const noteRequestKey = `bigbungi.saas.${accountId}.note-request.${pid}`;
    try {
      const history = turns[pid] || [];
      const bytes = new TextEncoder().encode(JSON.stringify({ instructions, history }));
      const digest = await crypto.subtle.digest("SHA-256", bytes);
      const signature = [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, "0")).join("");
      let previous;
      try { previous = JSON.parse(sessionStorage.getItem(noteRequestKey)); } catch { /* No saved request. */ }
      const requestId = previous?.signature === signature ? previous.id : crypto.randomUUID();
      sessionStorage.setItem(noteRequestKey, JSON.stringify({ id: requestId, signature }));
      const response = await requestAI({
        task: "notes",
        requestId,
        conversationId: pid,
        epoch: historyStore.epoch(pid),
        instructions,
        history,
        signal: controller.signal,
      });
      update({
        status: "complete",
        text: response.text,
        truncated: response.truncated,
        model: "BigBunGi AI",
      });
      sessionStorage.removeItem(noteRequestKey);
    } catch (error) {
      if (error.terminal) sessionStorage.removeItem(noteRequestKey);
      update({
        status: "error",
        error:
          error.name === "AbortError"
            ? "노트 생성을 중지했습니다."
            : error instanceof TypeError
              ? `${error.name}: ${error.message}`
              : error.message,
      });
    } finally {
      if (request.current === controller) {
        request.current = null;
        setPending(null);
      }
    }
  }
  return (
    <TutorContext.Provider
      value={{
        user,
        features,
        aiReady,
        historyEnabled: Boolean(accountApi),
        turns,
        studyCoverage,
        historyStore,
        conversationStates,
        drafts,
        setDrafts,
        pending,
        send,
        generateNote,
        noteGenerations,
        noteInstructions,
        setNoteInstructions,
        clearNote: (pid) =>
          setNoteGenerations((previous) => ({ ...previous, [pid]: null })),
        cancel: () => request.current?.abort(),
        clear: (pid) => {
          historyStore.update(pid, () => [], true);
          if (!historyStore.ready(pid)) historyStore.retry(pid);
        },
      }}
    >
      {children}
    </TutorContext.Provider>
  );
}

export function AINoteGenerator({
  problem,
  onAppend,
  onOpenAI,
}) {
  const tutor = useContext(TutorContext);
  const generation = tutor.noteGenerations[problem.id];
  const instructions = tutor.noteInstructions[problem.id] || "";
  const count = (tutor.turns[problem.id] || []).filter(
    (turn) => turn.answer && !turn.error,
  ).length;
  const ready = tutor.aiReady;
  const busy = !!tutor.pending;
  const generating =
    tutor.pending?.kind === "note" && tutor.pending.pid === problem.id;
  return (
    <section className="note-ai" aria-label="AI 복습 노트">
      <div className="note-ai-heading">
        <strong>
          <Sparkles size={14} /> AI 복습 노트
        </strong>
        <button
          className="note-ai-generate"
          disabled={
            !ready || !count || busy || !tutor.historyStore.ready(problem.id)
          }
          onClick={() => tutor.generateNote({ problem, instructions })}
        >
          {generating ? (
            <SquareTerminal size={13} className="loading-prompt" />
          ) : (
            <Sparkles size={13} />
          )}
          {generating ? "노트 생성 중…" : "AI 대화로 노트 생성"}
        </button>
      </div>
      <p>
        이 문제의 질문·답변 {count}개를 질문 한 줄·답변 한 문장과 핵심 코드
        1~3줄로 짧게 요약합니다. 추가 요청이 있으면 함께 반영합니다.
      </p>
      <label
        className="note-ai-instructions"
        htmlFor={`note-instructions-${problem.id}`}
      >
        노트 생성 요청 (선택사항)
        <textarea
          id={`note-instructions-${problem.id}`}
          rows={2}
          maxLength={2000}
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
      ) : ready ? (
        <small>
          {tutor.features.practiceAiProvider === "workers-ai"
            ? "문답을 Cloudflare Workers AI로 전송합니다. 정상 완료 시 AI 1회 사용"
            : "정상 완료 시 AI 1회 사용"}
        </small>
      ) : (
        <LoginLink className="note-ai-link">Google 로그인 후 AI 이용하기</LoginLink>
      )}
      {ready && !count && <button className="note-ai-link" onClick={onOpenAI}>이 문제에 대해 AI에 질문하기</button>}
      {busy && !generating && (
        <p role="status">다른 AI 요청이 끝난 뒤 생성할 수 있습니다.</p>
      )}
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
            <p className="gemini-limit">
              길이 제한으로 일부 내용이 생략됐을 수 있습니다.
            </p>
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
            <button
              disabled={generating}
              onClick={() => tutor.clearNote(problem.id)}
            >
              미리보기 버리기
            </button>
          </div>
        </div>
      )}
    </section>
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
  const tutor = useContext(TutorContext);
  const isStudy = !!studyData;
  const worksWithCloudflare = tutor.features?.practiceAiProvider === "workers-ai";
  const scopedStudy = isStudy && (worksWithCloudflare || !tutor.features?.ai || Boolean(tutor.features.homeAI));
  const [studyFilters, setStudyFilters] = useState({}), [studyConflict, setStudyConflict] = useState(null);
  const [contextOpen, setContextOpen] = useState(false);
  const [includeExecution, setIncludeExecution] = useState(true),
    [formError, setFormError] = useState("");
  const followLatest = useRef(true);
  const messages = useRef(null),
    input = useRef(null);
  const currentTurns = tutor.turns[problem.id] || [],
    draft = tutor.drafts[problem.id] || "";
  const ready = scopedStudy ? Boolean(tutor.user && tutor.features?.homeAI) : tutor.aiReady;
  const aiUnavailable = !(scopedStudy ? tutor.features?.homeAI : tutor.features?.ai);
  const conversation = tutor.conversationStates[problem.id] || {
    state: "loading",
  };
  const historyReady = tutor.historyStore.ready(problem.id);
  const busy = Boolean(tutor.pending);
  useEffect(() => {
    tutor.historyStore.load(problem.id);
  }, [problem.id, tutor.historyStore]);
  useEffect(() => { followLatest.current = true; }, [problem.id, hidden]);
  useEffect(() => {
    if (!hidden && messages.current && followLatest.current)
      messages.current.scrollTop = messages.current.scrollHeight;
  }, [currentTurns, hidden]);
  useEffect(() => {
    if (!expanded || hidden) return;
    const collapse = (event) => {
      if (
        event.key === "Escape" &&
        !event.isComposing &&
        !event.defaultPrevented
      ) {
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
      ...(scopedStudy ? { studyFilters, studyShortcut: options.shortcut, confirmedStudy: options.selection } : {}),
      examReview,
    });
    if (typeof outcome === "string") setFormError(outcome);
    else if (outcome?.conflict) setStudyConflict({ ...outcome.conflict, question, retryId });
  }
  const setDraft = (value) => {
    setStudyConflict(null);
    tutor.setDrafts((previous) => ({ ...previous, [problem.id]: value }));
  };
  const selectedLabels = (selection) => studyFilterLabels(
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
          <small className={ready ? "gemini-selected-model" : ""}>
            {scopedStudy
              ? "GPT-6 Luna · 답변 생성이 완료되면 AI 1회 사용"
              : "AI 질문·노트 생성 정상 완료 시 1회 사용"}
          </small>
        </div>
        <span className={`gemini-status ${ready ? "ready" : ""}`}>
          {aiUnavailable ? "준비 중" : ready ? "연결됨" : "로그인 필요"}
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
          aria-label={
            isStudy ? "홈 AI 대화 지우기" : "이 문제의 AI 대화 지우기"
          }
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
          <p className="gemini-persistence">{scopedStudy ? "홈 AI 연결을 준비 중입니다. 학습 기록은 아래 버튼으로 바로 조회할 수 있습니다." : "AI 질문과 노트 생성은 준비 중입니다. 잔여 횟수는 보존됩니다. 문제 풀이와 수동 노트는 무료로 이용할 수 있습니다."}</p>
        ) : !ready && <p className="gemini-persistence"><LoginLink>Google 로그인</LoginLink><span>가입 시 AI 질문·노트 생성 합산 10회</span></p>}
        {!scopedStudy && <div className="gemini-context-bar">
          <button
            aria-expanded={contextOpen}
            onClick={() => setContextOpen((value) => !value)}
          >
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
        </div>}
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
                  {result && result.code !== code && (
                    <em>이전 코드의 실행 결과</em>
                  )}
                </label>
                <small>완료된 최근 대화 최대 6개를 함께 보냅니다. 길면 오래된 대화부터 제외합니다. 전체 CSV와 기준 풀이·정답 키는 보내지 않습니다.</small>
              </>
            )}
          </div>
        )}
        {scopedStudy && <StudyFilters filters={studyFilters} catalog={studyData.catalog} loadMock={studyData.loadMock} disabled={busy || !historyReady}
          onChange={(filters) => { setStudyFilters(filters); setStudyConflict(null); setFormError(""); }}
          onShortcut={(label, shortcut) => submit(label, undefined, { shortcut })} />}
      </div>
      <div
        className="gemini-messages"
        id={`gemini-messages-${problem.id}`}
        ref={messages}
        onScroll={({ currentTarget }) => {
          followLatest.current = currentTarget.scrollHeight - currentTarget.scrollTop - currentTarget.clientHeight < 48;
        }}
        role="log"
        aria-label={isStudy ? "전체 학습 AI 대화" : "이 문제의 AI 대화"}
        aria-live="polite"
      >
        {!currentTurns.length && (
          <div className="gemini-empty">
            <Bot size={27} />
            <strong>
              {isStudy
                ? "학습 기록을 함께 정리해 볼까요?"
                : "어디에서 막혔나요?"}
            </strong>
            <p>
              {scopedStudy ? "질문을 쓰거나 참고 범위를 고르세요." : isStudy
                ? "문제별 AI 질문 이력과 노트,"
                : "질문할 때마다 지금 작성한 코드와"}
              {!scopedStudy && <><br />{isStudy
                ? "형광펜으로 강조한 내용을 참고합니다."
                : "현재 문제를 함께 읽고 답해 드려요."}</>}
            </p>
            <div>
              {(scopedStudy ? ready ? ["1유형 형광펜의 공통점을 정리해 줘", "다시 풀기로 표시한 문제의 노트를 요약해 줘"] : [] : isStudy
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
          <div className="gemini-turn" key={turn.id}>
            <div className="gemini-question">
              <p>{turn.question}</p>
              <small>
                {turn.studyScope ? (
                  [...studyFilterLabels(turn.studyScope.selection.filters), `문제 ${turn.studyScope.ids.length}개`].join(" · ")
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
              {turn.answer && (
                <Answer text={turn.answer} />
              )}
              {turn.truncated && (
                <p className="gemini-limit">
                  답변 길이 제한에 도달했습니다. 이어서 설명해 달라고 질문해
                  보세요.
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
        ))}
      </div>
      <form
        className="gemini-composer"
        onSubmit={(event) => {
          event.preventDefault();
          if (ready && historyReady && !busy && !studyConflict) submit();
        }}
      >
        {isStudy && tutor.studyCoverage && (
          <p className="gemini-study-coverage">{tutor.studyCoverage}</p>
        )}
        {scopedStudy && tutor.pending?.routing && tutor.pending.pid === problem.id && (
          <p className="gemini-study-coverage" role="status">질문의 참고 범위를 확인하는 중…</p>
        )}
        {studyConflict && <div className="study-conflict" role="group" aria-label="참고 범위 확인">
          <strong>선택한 필터와 질문의 참고 범위가 달라요.</strong>
          <p>현재 필터 <b>{selectedLabels(studyConflict.keep)}</b></p>
          <p>질문에서 찾은 범위 <b>{selectedLabels(studyConflict.replace)}</b></p>
          <div>
            <button type="button" disabled={busy} onClick={() => submit(studyConflict.question, studyConflict.retryId, { selection: studyConflict.keep, epoch: studyConflict.epoch })}>현재 필터 사용</button>
            <button type="button" disabled={busy} onClick={() => submit(studyConflict.question, studyConflict.retryId, { selection: studyConflict.replace, epoch: studyConflict.epoch })}>이번 질문만 변경</button>
            <button type="button" disabled={busy} onClick={() => setStudyConflict(null)}>취소</button>
          </div>
        </div>}
        {tutor.historyEnabled && (
          <div
            className={`gemini-history-status ${conversation.state}`}
            role="status"
          >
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
            {conversation.error && (
              <span className="gemini-form-error">{conversation.error}</span>
            )}
            {["error", "conflict"].includes(conversation.state) && (
              <>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => tutor.historyStore.retry(problem.id)}
                >
                  {conversation.state === "conflict"
                    ? "현재 변경 다시 저장"
                    : "대화 저장·복원 재시도"}
                </button>
                {conversation.state === "conflict" && (
                  <small>
                    다른 기기의 새 대화와 현재 변경을 합칩니다. 대화 지우기를
                    눌렀다면 삭제를 다시 적용합니다.
                  </small>
                )}
                {!!currentTurns.length && (
                  <button
                    type="button"
                    onClick={() => {
                      const url = URL.createObjectURL(
                        new Blob(
                          [
                            JSON.stringify(
                              { problem: problem.id, turns: currentTurns },
                              null,
                              2,
                            ),
                          ],
                          { type: "application/json" },
                        ),
                      );
                      const link = document.createElement("a");
                      link.href = url;
                      link.download = `${problem.id}-ai-history.json`;
                      link.click();
                      setTimeout(() => URL.revokeObjectURL(url), 1000);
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
        {busy &&
          tutor.pending.kind !== "note" &&
          tutor.pending.pid !== problem.id && (
            <p className="gemini-other-pending">
              다른 문제의 답변을 작성 중입니다. 기다리거나 중지해 주세요.
            </p>
          )}
        {formError && (
          <p className="gemini-form-error" role="alert">
            {formError}
          </p>
        )}
        <div className="gemini-input-wrap">
          <textarea
            ref={input}
            aria-label="AI에게 질문"
            disabled={aiUnavailable || (scopedStudy && busy)}
            rows={2}
            maxLength={4000}
            placeholder={
              ready
                ? isStudy
                  ? "학습 기록·노트·강조한 내용에 대해 질문하세요…"
                  : "현재 문제나 코드에 대해 질문하세요…"
                : aiUnavailable ? 'AI 서비스를 준비 중입니다…' : "Google 로그인 후 질문을 보내세요…"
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
                if (ready && historyReady && !busy && !studyConflict) submit();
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
              disabled={!ready || !historyReady || !draft.trim() || !!studyConflict}
            >
              <Send size={15} />
            </button>
          )}
        </div>
        <div className="gemini-composer-note">
          <span>{aiUnavailable ? "AI 기능은 아직 연결되지 않았습니다." : scopedStudy
            ? "질문과 참고 범위에 포함된 자료는 OpenAI로 전송됩니다." : worksWithCloudflare
              ? "질문·첨부 내용은 Cloudflare Workers AI로 전송됩니다."
              : "질문·첨부 내용은 Google Gemini로 전송됩니다."}</span>
          <span>Enter 전송 · Shift+Enter 줄바꿈</span>
        </div>
      </form>
    </section>
  );
}
