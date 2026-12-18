import { createContext, useContext, useEffect, useMemo, useRef, useState } from "react";
import { planStudyQuestion } from "./study-plan.js";
import { aiBalance, aiExhausted } from "./ai-quota.js";
import { useSaaS } from "./saas-context.js";
import { storedNoteRequestKey } from "./saas-client.js";
import { makeContext } from "./ai-context.js";
import { createConversationStore } from "./conversation-store.js";
import { useAITransfer } from "./AITransfer.jsx";
import { planStudySelection, prepareStudyReply } from "./scoped-study.js";
import { MAX_CONVERSATION_TURNS, MAX_QUESTION_CHARS } from "../../shared/ai-limits.mjs";

function generationError(error, task) {
  if (error.name === "AbortError") return `${task} 생성을 중지했습니다.`;
  return error instanceof TypeError ? `${error.name}: ${error.message}` : error.message;
}

const TutorContext = createContext(null);

export const useTutor = () => useContext(TutorContext);

export function AIProvider({ children, registerBeforeLogout, account }) {
  const { user, api, features, serverAI } = account;
  const { rights } = useSaaS();
  const exhausted = aiExhausted(rights);
  const accountId = user?.id;
  const accountApi = user ? api : null;
  const aiReady = Boolean(user && features?.ai);
  const { authorize, transferDialog } = useAITransfer(accountApi);
  const [drafts, setDrafts] = useState({});
  const [conversationStates, setConversationStates] = useState({});
  const historyStore = useMemo(
    () =>
      createConversationStore(
        accountApi,
        (pid, record) => {
          setConversationStates((previous) => ({ ...previous, [pid]: record }));
        },
        2000,
        (pid, epoch) => {
          try {
            localStorage.setItem(
              "bigbungi.saas.conversation-event",
              JSON.stringify({
                account: accountId,
                pid,
                epoch,
                nonce: crypto.randomUUID(),
              }),
            );
          } catch {
            /* Server deletion is already confirmed. */
          }
        },
      ),
    [accountApi, accountId],
  );
  useEffect(() => {
    if (!accountId) return;
    const cleared = (event) => {
      if (event.key !== "bigbungi.saas.conversation-event") return;
      try {
        const value = JSON.parse(event.newValue);
        if (value.account === accountId) historyStore.retry(value.pid);
      } catch {
        /* Unrelated storage. */
      }
    };
    window.addEventListener("storage", cleared);
    return () => window.removeEventListener("storage", cleared);
  }, [historyStore, accountId]);
  const [pending, setPending] = useState(null);
  const [studyCoverage, setStudyCoverage] = useState("");
  const [noteGenerations, setNoteGenerations] = useState({});
  const [noteInstructions, setNoteInstructions] = useState({});
  const request = useRef(null),
    requestDone = useRef(null);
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
      registerBeforeLogout?.(
        async () => {
          request.current?.abort();
          if (requestDone.current) await requestDone.current.catch(() => {});
          return historyStore.flushAll();
        },
        {
          snapshot: () => historyStore.snapshots(),
          discard: () => {
            request.current?.abort();
            historyStore.stop();
          },
        },
      ),
    [historyStore, registerBeforeLogout],
  );
  async function requestAI(params) {
    const { signal, conversationId, epoch } = params;
    const transferProvider = params.task === "study-filtered" ? "openai" : features.practiceAiProvider || "gemini";
    const checkConversation = () => {
      signal.throwIfAborted();
      if (epoch !== historyStore.epoch(conversationId) || !historyStore.ready(conversationId))
        throw new Error("대화가 변경되었습니다. 최신 기록을 확인한 뒤 다시 보내 주세요.");
    };
    const promise = serverAI({
      ...params,
      transferProvider,
      authorizeTransfer: async (payload) => {
        checkConversation();
        if (payload.transferProvider !== transferProvider)
          throw new Error("AI 서비스가 변경되었습니다. 다시 질문해 주세요.");
        await authorize(payload, signal);
        checkConversation();
      },
    });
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
        current.some((turn) => turn.id === id)
          ? current.map((turn) => (turn.id === id ? { ...turn, ...change } : turn))
          : current,
      Boolean(change.status),
    );
  }
  function finishRequest(controller) {
    if (request.current !== controller) return;
    request.current = null;
    setPending(null);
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
    const scopedStudy = !!studyData;
    if (request.current || (!scopedStudy && !aiReady)) return;
    const turns = conversationStates[problem.id]?.turns || [];
    const previousTurn = retryId && turns.find((turn) => turn.id === retryId);
    const savedSelection = previousTurn?.studyScope?.selection;
    const newGenerationBlocked = exhausted && (!previousTurn?.aiRequestId || previousTurn.aiTerminal);
    if (!scopedStudy && newGenerationBlocked) return "무료 AI 횟수를 모두 사용했습니다.";
    if (
      scopedStudy &&
      !studyShortcut &&
      !features?.homeAI &&
      (savedSelection?.action ?? confirmedStudy?.action ?? "answer") === "answer"
    )
      return "홈 AI 연결을 확인한 뒤 질문해 주세요.";
    if (!historyStore.ready(problem.id)) return "AI 대화 저장·복원이 완료된 뒤 다시 보내 주세요.";
    if (!retryId && turns.length >= MAX_CONVERSATION_TURNS)
      return `대화가 ${MAX_CONVERSATION_TURNS}개에 도달했습니다. 내 프로필의 계정 관리에서 기록을 백업한 뒤 이 대화를 지우면 새 질문을 보낼 수 있습니다.`;
    let context;
    try {
      context = makeContext(problem, code, result, includeExecution, examReview);
    } catch (error) {
      return error.message;
    }
    if (!question.trim()) return "질문을 입력해 주세요.";
    if (question.length > MAX_QUESTION_CHARS) return "질문은 4,000자 이내로 입력해 주세요.";
    const pid = problem.id,
      id =
        retryId ||
        globalThis.crypto?.randomUUID?.() ||
        `turn-${Date.now()}-${Math.random().toString(36).slice(2)}`,
      controller = new AbortController();
    const history = turns.filter((turn) => turn.id !== retryId && turn.answer && !turn.error);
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
      ...(!scopedStudy
        ? {
            aiRequestId:
              retryId && !previousTurn?.aiTerminal
                ? previousTurn?.aiRequestId || id
                : crypto.randomUUID(),
            aiTerminal: false,
          }
        : {}),
    };
    let recorded = false;
    // Bind the request to the conversation that supplied its history, even across async reads.
    const epoch = historyStore.epoch(pid);
    const recordTurn = () => {
      if (retryId) updateTurn(pid, id, turn);
      else {
        historyStore.update(pid, (current) => [...current, turn], true);
        setDrafts((previous) => ({ ...previous, [pid]: "" }));
      }
      recorded = true;
    };
    request.current = controller;
    setPending({ pid, id, routing: scopedStudy && !studyShortcut && !confirmedStudy && !savedSelection });
    try {
      if (scopedStudy) {
        setStudyCoverage("");
        let selection = confirmedStudy || savedSelection;
        if (!selection) {
          const proposed = studyShortcut || planStudyQuestion(turn.question);
          controller.signal.throwIfAborted();
          if (proposed.action === "clarify") return proposed.message || "찾을 목록이나 요약할 기록을 질문에 적어 주세요.";
          const plan = planStudySelection(proposed, studyFilters || {}, history);
          if (plan.conflict) return { conflict: { ...plan.conflict, epoch } };
          selection = plan.selection;
        }
        if (newGenerationBlocked && selection.action === "answer")
          return "AI 답변은 더 생성할 수 없습니다. 목록 조회나 원문 모아보기를 이용해 주세요.";
        setPending({ pid, id });
        const reply = await prepareStudyReply(studyData, selection, turn.question, {
          api: accountApi,
          snapshots: historyStore.snapshots,
          signal: controller.signal,
        });
        if (epoch !== historyStore.epoch(pid) || !historyStore.ready(pid))
          return "대화가 변경되었습니다. 최신 대화를 확인한 뒤 다시 보내 주세요.";
        turn.studyScope = reply.scope;
        setStudyCoverage(reply.coverage);
        if (reply.answer !== undefined) {
          turn.answer = reply.answer;
          turn.status = "complete";
          recordTurn();
          return;
        }
        if (!features?.homeAI) return "홈 AI 연결을 확인한 뒤 질문해 주세요.";
        turn.aiRequestId =
          previousTurn?.aiRequestId && !previousTurn.aiTerminal
            ? previousTurn.aiRequestId
            : crypto.randomUUID();
        turn.aiTerminal = false;
        context = reply.context;
      }
      const response = await requestAI({
        task: scopedStudy ? "study-filtered" : "chat",
        // Declining leaves the draft intact, including when no request was previously made.
        beforeSend: recordTurn,
        recoveryOnly: exhausted,
        requestId: turn.aiRequestId || id,
        conversationId: pid,
        epoch,
        context,
        question,
        history: scopedStudy ? [] : history,
        signal: controller.signal,
      });
      if (!recorded) {
        if (epoch !== historyStore.epoch(pid) || !historyStore.ready(pid)) return "대화가 변경되었습니다.";
        recordTurn();
      }
      updateTurn(pid, id, {
        answer: response.text,
        truncated: response.truncated,
        status: "complete",
      });
    } catch (error) {
      const message = generationError(error, "응답");
      if (!recorded) {
        if (error.declined) return;
        // A retry can discover a terminal or deleted answer before any transfer.
        if (!previousTurn || (!error.unavailable && !error.terminal)) return message;
      }
      updateTurn(pid, id, {
        error: message,
        status: "error",
        aiTerminal: Boolean(error.terminal),
        ...(error.unavailable ? { aiUnavailable: error.unavailable } : {}),
      });
    } finally {
      finishRequest(controller);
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
    const epoch = historyStore.epoch(pid);
    const noteRequestKey = storedNoteRequestKey(accountId, pid);
    try {
      const history = conversationStates[pid]?.turns || [];
      const bytes = new TextEncoder().encode(JSON.stringify({ instructions, history }));
      const digest = await crypto.subtle.digest("SHA-256", bytes);
      const signature = [...new Uint8Array(digest)]
        .map((byte) => byte.toString(16).padStart(2, "0"))
        .join("");
      let previous;
      try {
        previous = JSON.parse(sessionStorage.getItem(noteRequestKey));
      } catch {
        /* No saved request. */
      }
      const requestId = exhausted || previous?.signature === signature ? previous?.id : crypto.randomUUID();
      if (!exhausted) sessionStorage.setItem(noteRequestKey, JSON.stringify({ id: requestId, signature }));
      const response = await requestAI({
        task: "notes",
        recoveryOnly: exhausted,
        requestId,
        conversationId: pid,
        epoch,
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
      if (error.terminal || error.unavailable) sessionStorage.removeItem(noteRequestKey);
      if (error.declined) {
        setNoteGenerations((previous) => ({ ...previous, [pid]: null }));
        return;
      }
      update({
        status: "error",
        error: generationError(error, "노트"),
      });
    } finally {
      finishRequest(controller);
    }
  }
  return (
    <TutorContext.Provider
      value={{
        user,
        features,
        aiReady,
        exhausted,
        balance: aiBalance(rights?.total),
        historyEnabled: Boolean(accountApi),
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
        clearNote: (pid) => setNoteGenerations((previous) => ({ ...previous, [pid]: null })),
        cancel: () => request.current?.abort(),
        clear: (pid) => {
          historyStore.update(pid, () => [], true);
          if (!historyStore.ready(pid)) historyStore.retry(pid);
        },
      }}
    >
      {children}
      {transferDialog}
    </TutorContext.Provider>
  );
}
