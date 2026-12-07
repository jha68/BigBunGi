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
  ExternalLink,
  KeyRound,
  SquareTerminal,
  Maximize2,
  Minimize2,
  RotateCcw,
  Send,
  Settings2,
  ShieldCheck,
  Sparkles,
  Square,
  Trash2,
  XCircle,
} from "lucide-react";
import Answer from "./Markdown.jsx";
import {
  modelPriceLabel,
  modelPriceDetail,
  pricingSource,
  affordableModels,
  freeTierLabel,
} from "./model-pricing.js";
import { askGemini, listModels, makeContext, redactSecrets } from "./gemini.js";
import { withKeyFallback } from "./gemini-failover.js";
import "./gemini.css";
import { createSettingsStore } from "./gemini-settings.js";
import { createConversationStore } from "./gemini-history.js";
import { makeStudyContext, STUDY_PROMPTS } from "./study-context.js";
import { STUDY_SHORTCUTS, loadStudyEvidence, renderStudyRecords } from "./scoped-study.js";
import { resolveStudyFilters, studyFilterLabels } from "../../shared/study-filters.mjs";
import StudyFilters from "./StudyFilters.jsx";

const TutorContext = createContext(null);

export function GeminiProvider({
  children,
  settingsApi,
  registerBeforeLogout,
  saas,
}) {
  const [access, setAccess] = useState(null);
  const accessPromise = useRef(null);
  useEffect(() => {
    if (saas) return;
    accessPromise.current = fetch(
      import.meta.env.BASE_URL + "content/model-access.json",
      { cache: "no-store", signal: AbortSignal.timeout(15000) },
    )
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        setAccess(data);
        return data;
      })
      .catch(() => null);
  }, []);
  // Plaintext credentials and conversations stay out of browser storage/backups.
  const [persistence, setPersistence] = useState({
    state: settingsApi && !saas ? "loading" : "session",
    error: "",
  });
  const store = useMemo(
    () =>
      settingsApi && !saas ? createSettingsStore(settingsApi, setPersistence) : null,
    [settingsApi],
  );
  const preferred = useRef(""),
    providerLive = useRef(true),
    settingsSession = useRef(null);
  const [keyDraft, setKeyDraft] = useState("");
  const [backupKeyDraft, setBackupKeyDraft] = useState("");
  const [activeKeyIndex, setActiveKeyIndex] = useState(0);
  const [connection, setConnection] = useState({ status: "idle", error: "" });
  const activeConnection = saas
    ? { status: saas.user && saas.features?.ai ? "ready" : "idle", error: "" }
    : connection;
  const [models, setModels] = useState(saas ? [{ name: 'server', label: 'BigBunGi AI' }] : []),
    [model, setModel] = useState(saas ? 'server' : "");
  const [turns, setTurns] = useState({}),
    [drafts, setDrafts] = useState({});
  const [conversationStates, setConversationStates] = useState({});
  const historyStore = useMemo(
    () =>
      createConversationStore(settingsApi, (pid, record) => {
        setTurns((previous) => ({ ...previous, [pid]: record.turns }));
        setConversationStates((previous) => ({ ...previous, [pid]: record }));
      }, 2000, { saas: !!saas?.user, onClear: (pid, epoch) => {
        try { localStorage.setItem("bigbungi.saas.conversation-event", JSON.stringify({ account: saas.user.id, pid, epoch, nonce: crypto.randomUUID() })); } catch { /* Server deletion is already confirmed. */ }
      } }),
    [settingsApi, saas?.user?.id],
  );
  useEffect(() => {
    if (!saas?.user) return;
    const cleared = event => {
      if (event.key !== "bigbungi.saas.conversation-event") return;
      try { const value = JSON.parse(event.newValue); if (value.account === saas.user.id) historyStore.retry(value.pid); } catch { /* unrelated storage */ }
    };
    window.addEventListener("storage", cleared);
    return () => window.removeEventListener("storage", cleared);
  }, [historyStore, saas?.user?.id]);
  const [pending, setPending] = useState(null);
  const [studyCoverage, setStudyCoverage] = useState("");
  const [noteGenerations, setNoteGenerations] = useState({});
  const [noteInstructions, setNoteInstructions] = useState({});
  const activeKey = useRef(""),
    configuredKeys = useRef([]),
    activeIndex = useRef(0),
    request = useRef(null),
    requestDone = useRef(null),
    connecting = useRef(null);

  async function restoreSettings() {
    const session = settingsSession.current;
    if (!session || !store) return;
    try {
      const { settings } = await store.load();
      if (settingsSession.current !== session || !settings) return;
      const { apiKey, activeKeyIndex = 0, model } = settings;
      const backupApiKey = settings.backupApiKey || "";
      preferred.current = model;
      setKeyDraft(apiKey);
      setBackupKeyDraft(backupApiKey);
      await connect({ key: apiKey, backupKey: backupApiKey, activeKeyIndex, rememberedModel: model, persist: false });
    } catch {
      /* The persistence status exposes a retry without erasing saved data. */
    }
  }
  useEffect(() => {
    if (!store) return;
    settingsSession.current = {};
    store.start();
    restoreSettings();
    return () => {
      settingsSession.current = null;
      store.stop();
    };
  }, [store]);

  useEffect(() => {
    providerLive.current = true;
    return () => {
      providerLive.current = false;
      request.current?.abort();
      connecting.current?.abort();
      connecting.current = null;
    };
  }, []);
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
  function updateKey(value, index = 0) {
    activeKey.current = "";
    if (index === 1) setBackupKeyDraft(value);
    else setKeyDraft(value);
    setModels([]);
    setModel("");
    setConnection({ status: "idle", error: "" });
  }
  function saveKeys(chosenModel = preferred.current) {
    if (configuredKeys.current[0] && chosenModel)
      store?.save({
        apiKey: configuredKeys.current[0],
        backupApiKey: configuredKeys.current[1] || "",
        activeKeyIndex: activeIndex.current,
        model: chosenModel,
      });
  }
  async function connect(options = {}) {
    if (request.current || connecting.current) return;
    const keys = [
        (options.key ?? keyDraft).trim(),
        (options.backupKey ?? backupKeyDraft).trim(),
      ],
      controller = new AbortController();
    connecting.current = controller;
    const timer = setTimeout(() => controller.abort(), 20000);
    setConnection({ status: "checking", error: "" });
    try {
      const [outcomes, policy] = await Promise.all([
        Promise.allSettled(
          keys.map((key, index) =>
            key && (index === 0 || key !== keys[0])
              ? listModels(key, controller.signal)
              : Promise.resolve([]),
          ),
        ),
        accessPromise.current,
      ]);
      const listed = [
        ...new Map(
          outcomes
            .flatMap((outcome) =>
              outcome.status === "fulfilled" ? outcome.value : [],
            )
            .map((item) => [item.name, item]),
        ).values(),
      ];
      if (!listed.length)
        throw new Error(
          redactSecrets(
            outcomes
              .map((outcome, index) =>
                outcome.status === "rejected"
                  ? `API 키 ${index + 1}\n${outcome.reason.message}`
                  : "",
              )
              .filter(Boolean)
              .join("\n\n"),
            keys,
          ),
        );
      const available = affordableModels(listed, policy);
      if (!available.length)
        throw new Error(
          "무료 플랜 지원 또는 입력·출력 중 하나가 $1 미만인 사용 가능 모델이 없습니다.",
        );
      if (connecting.current !== controller) return;
      configuredKeys.current = keys;
      const rememberedIndex = options.activeKeyIndex || 0;
      const usable = (index) =>
        outcomes[index]?.status === "fulfilled" &&
        outcomes[index].value.length > 0;
      const index = usable(rememberedIndex)
        ? rememberedIndex
        : usable(0)
          ? 0
          : 1;
      activeIndex.current = index;
      activeKey.current = keys[index];
      setActiveKeyIndex(index);
      setModels(available);
      const remembered = options.rememberedModel || preferred.current;
      const chosen =
        available.find((item) => item.name === remembered)?.name ||
        available[0].name;
      setModel(chosen);
      preferred.current = chosen;
      setConnection({ status: "ready", error: "" });
      if (options.persist !== false) saveKeys(chosen);
      if (remembered && chosen !== remembered)
        setPersistence((current) => ({
          ...current,
          error:
            "저장한 모델을 현재 사용할 수 없어 가장 저렴한 사용 가능 모델을 선택했습니다.",
        }));
    } catch (error) {
      if (connecting.current !== controller) return;
      activeKey.current = "";
      setConnection({
        status: "error",
        error:
          error.name === "AbortError"
            ? "연결 시간이 초과됐습니다. 네트워크를 확인해 주세요."
            : error.message || "연결하지 못했습니다.",
      });
    } finally {
      clearTimeout(timer);
      if (connecting.current === controller) connecting.current = null;
    }
  }
  function disconnect() {
    request.current?.abort();
    connecting.current?.abort();
    connecting.current = null;
    activeKey.current = "";
    configuredKeys.current = [];
    activeIndex.current = 0;
    setActiveKeyIndex(0);
    setKeyDraft("");
    setBackupKeyDraft("");
    setModel("");
    preferred.current = "";
    setModels([]);
    setConnection({ status: "idle", error: "" });
    store?.save(null);
  }
  function chooseModel(value) {
    setModel(value);
    preferred.current = value;
    if (activeKey.current) saveKeys(value);
  }
  async function requestWithKeys(params, onAttempt) {
    if (saas) {
      const promise = saas.serverAI(params);
      requestDone.current = promise;
      try { return await promise; } finally { if (requestDone.current === promise) requestDone.current = null; }
    }
    const keys = configuredKeys.current.slice();
    const response = await withKeyFallback({
      keys,
      activeIndex: activeIndex.current,
      signal: params.signal,
      onAttempt,
      run: (key, index, signal) =>
        askGemini({ ...params, apiKey: key, signal, redactionKeys: keys }),
    });
    if (providerLive.current && activeIndex.current !== response.index) {
      activeIndex.current = response.index;
      activeKey.current = keys[response.index];
      setActiveKeyIndex(response.index);
      saveKeys(params.model);
    }
    return response.result;
  }
  function updateTurn(pid, id, change) {
    const safe = { ...change };
    for (const field of ["question", "answer", "error", "retryError"])
      if (typeof safe[field] === "string")
        safe[field] = redactSecrets(safe[field], configuredKeys.current);
    historyStore.update(
      pid,
      (current) =>
        current.some(turn => turn.id === id)
          ? current.map((turn) => (turn.id === id ? { ...turn, ...safe } : turn)) : current,
      !!safe.status,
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
    if (request.current || (!scopedStudy && activeConnection.status !== "ready")) return;
    const previousTurn = retryId && turns[problem.id]?.find((turn) => turn.id === retryId);
    const savedSelection = previousTurn?.studyScope?.selection;
    if (scopedStudy && !studyShortcut && !saas.features?.homeAI &&
        (savedSelection?.action ?? confirmedStudy?.action ?? "answer") === "answer")
      return "홈 AI 연결을 확인한 뒤 질문해 주세요.";
    if (!historyStore.ready(problem.id))
      return "AI 대화 저장·복원이 완료된 뒤 다시 보내 주세요.";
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
      question: redactSecrets(question.trim(), configuredKeys.current),
      status: "pending",
      answer: "",
      error: "",
      model,
      contextLines: code.split("\n").length,
      withExecution: !!context.lastExecution,
      at: new Date().toISOString(),
      ...(saas && !scopedStudy ? { aiRequestId: retryId && !previousTurn?.aiTerminal ? (previousTurn?.aiRequestId || id) : crypto.randomUUID(), aiTerminal: false } : {}),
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
          const proposed = studyShortcut || await saas.api("/ai/study/route", "POST", {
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
          api: settingsApi, snapshots: historyStore.snapshots, signal: controller.signal,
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
        if (!saas.features?.homeAI) return "홈 AI 연결을 확인한 뒤 질문해 주세요.";
        turn.aiRequestId = previousTurn?.aiRequestId && !previousTurn.aiTerminal ? previousTurn.aiRequestId : crypto.randomUUID();
        turn.aiTerminal = false;
        context = { documents: evidence.documents, whole: !!selection.whole };
        recordTurn();
      } else if (studyData) {
        let records = null,
          loadError = "";
        let currentData = {
          ...studyData,
          serverEnabled: !!settingsApi,
          noteSource: "current-browser",
        };
        if (settingsApi) {
          const [historyResult, stateResult] = await Promise.allSettled([
            settingsApi("/conversations"),
            settingsApi("/state"),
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
      const response = await requestWithKeys(
        {
          model,
          task: scopedStudy ? "study-filtered" : studyData ? "study" : "chat",
          requestId: turn.aiRequestId || id,
          conversationId: pid, epoch: historyStore.epoch(pid),
          context,
          question,
          history: scopedStudy ? [] : history,
          signal: controller.signal,
          onText: (text) => updateTurn(pid, id, { answer: text }),
        },
        ({ index, previousError }) => {
          updateTurn(pid, id, {
            answer: "",
            keyNumber: index + 1,
            retryError: previousError,
          });
          setPending({
            pid,
            id,
            keyNumber: index + 1,
            retrying: !!previousError,
          });
        },
      );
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
      updateTurn(pid, id, { error: message, status: "error", ...(saas ? { aiTerminal: !!error.terminal, ...(error.unavailable ? { aiUnavailable: error.unavailable } : {}) } : {}) });
    } finally {
      if (request.current === controller) {
        request.current = null;
        setPending(null);
      }
    }
  }
  async function generateNote({ problem, instructions = "" }) {
    if (request.current || activeConnection.status !== "ready") return;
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
    const noteRequestKey = saas?.user ? `bigbungi.saas.${saas.user.id}.note-request.${pid}` : null;
    try {
      let noteRequestId;
      if (noteRequestKey) {
        const bytes = new TextEncoder().encode(JSON.stringify({ instructions, history: turns[pid] || [] }));
        const signature = [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map(x => x.toString(16).padStart(2, '0')).join('');
        let previous;
        try { previous = JSON.parse(sessionStorage.getItem(noteRequestKey)); } catch { /* no saved request */ }
        noteRequestId = previous?.signature === signature ? previous.id : crypto.randomUUID();
        sessionStorage.setItem(noteRequestKey, JSON.stringify({ id: noteRequestId, signature }));
      }
      const response = await requestWithKeys(
        {
          model,
          task: "notes",
          requestId: noteRequestId,
          conversationId: pid, epoch: historyStore.epoch(pid),
          instructions,
          history: turns[pid] || [],
          signal: controller.signal,
        },
        ({ index, previousError }) => {
          update({ keyNumber: index + 1, retryError: previousError });
          setPending({
            pid,
            kind: "note",
            keyNumber: index + 1,
            retrying: !!previousError,
          });
        },
      );
      update({
        status: "complete",
        text: response.text,
        truncated: response.truncated,
        model: models.find((item) => item.name === model)?.label || model,
      });
      if (noteRequestKey) sessionStorage.removeItem(noteRequestKey);
    } catch (error) {
      if (noteRequestKey && error.terminal) sessionStorage.removeItem(noteRequestKey);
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
        saas,
        access,
        keyDraft,
        backupKeyDraft,
        activeKeyIndex,
        updateKey,
        connection: activeConnection,
        models,
        model,
        setModel: chooseModel,
        connect: () => connect(),
        disconnect,
        settingsEnabled: !!store,
        historyEnabled: !!settingsApi,
        persistence,
        retrySettings: () =>
          store?.hasIntent ? store.retry() : restoreSettings(),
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

export function GeminiNoteGenerator({
  problem,
  code,
  result,
  onAppend,
  onOpenAI,
}) {
  const tutor = useContext(TutorContext);
  const generation = tutor.noteGenerations[problem.id];
  const instructions = tutor.noteInstructions[problem.id] || "";
  const count = (tutor.turns[problem.id] || []).filter(
    (turn) => turn.answer && !turn.error,
  ).length;
  const ready = tutor.connection.status === "ready";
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
      {tutor.saas && !tutor.saas.features?.ai ? (
        <small>AI 노트 생성은 준비 중입니다. 수동 노트는 계속 작성할 수 있습니다.</small>
      ) : ready ? (
        <small>
          {tutor.saas ? (tutor.saas.features?.practiceAiProvider === "workers-ai"
            ? "문답을 Cloudflare Workers AI로 전송합니다. 정상 완료 시 AI 1회 사용"
            : "정상 완료 시 AI 1회 사용") : <>AI 질문과 동일한 모델:{" "}
          {tutor.models.find((item) => item.name === tutor.model)?.label} · 같은
          API 키의 할당량·요금 적용</>}
        </small>
      ) : (
        <button className="note-ai-link" onClick={onOpenAI}>
          {tutor.saas ? 'Google 로그인 후 AI 이용하기' : 'AI 질문에서 키와 모델 연결하기'}
        </button>
      )}
      {ready && !count && <p>먼저 AI 질문에서 이 문제에 대해 질문해 보세요.</p>}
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
      {generation?.retryError && generation.status !== "error" && (
        <details className="gemini-key-retry">
          <summary>
            {generation.keyNumber}번 API 키로 재시도
            {generating ? " 중…" : "했습니다."}
          </summary>
          <pre>{generation.retryError}</pre>
        </details>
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

export function GeminiTutor({
  problem,
  code,
  result,
  hidden,
  expanded = false,
  onExpandedChange,
  studyData,
  onSelectProblem,
  examReview,
}) {
  const tutor = useContext(TutorContext);
  const isStudy = !!studyData;
  const worksWithCloudflare = tutor.saas?.features?.practiceAiProvider === "workers-ai";
  const scopedStudy = isStudy && !!tutor.saas && (worksWithCloudflare || !tutor.saas.features?.ai || !!tutor.saas.features?.homeAI);
  const [studyFilters, setStudyFilters] = useState({}), [studyConflict, setStudyConflict] = useState(null);
  const [settingsOpen, setSettingsOpen] = useState(false),
    [contextOpen, setContextOpen] = useState(false);
  const [includeExecution, setIncludeExecution] = useState(true),
    [formError, setFormError] = useState("");
  const messages = useRef(null),
    input = useRef(null);
  const currentTurns = tutor.turns[problem.id] || [],
    draft = tutor.drafts[problem.id] || "";
  const ready = scopedStudy ? !!tutor.saas.user && !!tutor.saas.features?.homeAI : tutor.connection.status === "ready",
    showSettings = !tutor.saas && (settingsOpen || !ready);
  const aiUnavailable = !!tutor.saas && !(scopedStudy ? tutor.saas.features?.homeAI : tutor.saas.features?.ai);
  const conversation = tutor.conversationStates[problem.id] || {
    state: "loading",
  };
  const historyReady = tutor.historyStore.ready(problem.id);
  const checking =
      tutor.connection.status === "checking" ||
      tutor.persistence.state === "loading",
    busy = !!tutor.pending;
  useEffect(() => {
    tutor.historyStore.load(problem.id);
  }, [problem.id, tutor.historyStore]);
  useEffect(() => {
    if (!hidden && messages.current)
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
    <section className="gemini-panel" aria-label={tutor.saas ? "AI 튜터" : "Gemini 튜터"}>
      <div className="gemini-heading">
        <span className="gemini-avatar">
          <Sparkles size={17} />
        </span>
        <div>
          <strong>{isStudy ? "전체 학습 AI" : tutor.saas ? "AI 튜터" : "Gemini 튜터"}</strong>
          <small className={ready ? "gemini-selected-model" : ""}>
            {scopedStudy ? "GPT-6 Luna · 답변 생성이 완료되면 AI 1회 사용" : tutor.saas ? 'AI 질문·노트 생성 정상 완료 시 1회 사용' : ready ? (
              <>
                <span>
                  {tutor.models.find((m) => m.name === tutor.model)?.label}
                </span>
                <span
                  className="gemini-inline-price"
                  title={modelPriceDetail(tutor.model)}
                >
                  {modelPriceLabel(tutor.model, true)}
                </span>
                <span
                  className={`gemini-free-tier ${freeTierLabel(tutor.model, tutor.access) === "무료 플랜 지원" ? "supported" : ""}`}
                >
                  {freeTierLabel(tutor.model, tutor.access)}
                </span>
              </>
            ) : isStudy ? (
              "문제별 질문·노트·형광펜을 함께 보는 AI"
            ) : (
              "내 문제와 코드를 함께 보는 AI"
            )}
          </small>
        </div>
        <span className={`gemini-status ${ready ? "ready" : ""}`}>
          {aiUnavailable ? "준비 중" : ready ? "연결됨" : tutor.saas ? "로그인 필요" : "키 연결 필요"}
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
        {!tutor.saas && <button
          aria-label="Gemini 연결 설정"
          title="연결 설정"
          onClick={() => setSettingsOpen((value) => !value)}
        >
          <Settings2 size={15} />
        </button>}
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
      {aiUnavailable ? (
        <p className="gemini-persistence">{scopedStudy ? "홈 AI 연결을 준비 중입니다. 학습 기록은 아래 버튼으로 바로 조회할 수 있습니다." : "AI 질문과 노트 생성은 준비 중입니다. 잔여 횟수는 보존됩니다. 문제 풀이와 수동 노트는 무료로 이용할 수 있습니다."}</p>
      ) : tutor.saas && !ready && <p className="gemini-persistence"><a href="/api/auth/google">Google 로그인</a> · 가입 시 AI 질문·노트 생성 합산 10회</p>}
      {showSettings && (
        <div className="gemini-settings">
          <label htmlFor="gemini-key">
            내 Gemini API 키 1{" "}
            <a
              href="https://aistudio.google.com/apikey"
              target="_blank"
              rel="noreferrer"
            >
              키 발급
              <ExternalLink size={10} />
            </a>
          </label>
          <div className="gemini-key-row">
            <KeyRound size={14} />
            <input
              id="gemini-key"
              type="password"
              autoComplete="off"
              spellCheck={false}
              placeholder="Google AI Studio API 키"
              value={tutor.keyDraft}
              disabled={checking || busy}
              onChange={(event) => tutor.updateKey(event.target.value)}
            />
            <button
              onClick={tutor.connect}
              disabled={checking || busy || !tutor.keyDraft.trim()}
            >
              {checking ? (
                <SquareTerminal size={13} className="loading-prompt" />
              ) : ready ? (
                <Check size={13} />
              ) : null}
              {checking ? "확인 중" : ready ? "다시 연결" : "키 연결"}
            </button>
          </div>
          <label htmlFor="gemini-backup-key">Gemini API 키 2 (선택)</label>
          <div className="gemini-key-row">
            <KeyRound size={14} />
            <input
              id="gemini-backup-key"
              type="password"
              autoComplete="off"
              spellCheck={false}
              placeholder="실패 시 재시도할 보조 API 키"
              value={tutor.backupKeyDraft}
              disabled={checking || busy}
              onChange={(event) => tutor.updateKey(event.target.value, 1)}
            />
          </div>
          <small>
            키를 입력·수정한 뒤 키 연결을 누르세요. 요청 실패 시 다른 키로 한 번
            재시도합니다. 같은 프로젝트의 키는 할당량을 공유할 수 있습니다.
          </small>
          {ready && (
            <p className="gemini-active-key">
              현재 {tutor.activeKeyIndex + 1}번 API 키 사용 · 성공한 키로 다음
              요청을 시작합니다.
            </p>
          )}
          {ready && (
            <>
              <div className="gemini-model-row">
                <label htmlFor="gemini-model">모델</label>
                <select
                  id="gemini-model"
                  value={tutor.model}
                  onChange={(e) => tutor.setModel(e.target.value)}
                  disabled={busy}
                >
                  {tutor.models.map((model) => (
                    <option key={model.name} value={model.name}>
                      {model.label} · {modelPriceLabel(model.name)} ·{" "}
                      {freeTierLabel(model.name, tutor.access)}
                    </option>
                  ))}
                </select>
                <button onClick={tutor.disconnect} disabled={busy}>
                  {tutor.settingsEnabled ? "저장된 키·모델 삭제" : "연결 해제"}
                </button>
              </div>
              <div className="gemini-price-info">
                <p>
                  무료 플랜 지원 또는 입력·출력 중 하나라도 $1 미만 · 입력 단가
                  오름차순, 동률이면 출력 단가순
                </p>
                <p>
                  {freeTierLabel(tutor.model, tutor.access)} · 공개 모델 정책
                  기준이며, 키별 지역·할당량·잔여 무료 한도는 별도입니다.
                </p>
                <a
                  href={tutor.access?.source || pricingSource.officialUrl}
                  target="_blank"
                  rel="noreferrer"
                >
                  무료 플랜 공식 안내
                </a>
                <p>{modelPriceDetail(tutor.model)}</p>
                <small>
                  무료 한도·캐시·배치 요금은 별도이며, latest 별칭의 가격은
                  변경될 수 있습니다.
                </small>
                <span>
                  조회 {pricingSource.retrievedAt} ·{" "}
                  <a
                    href={pricingSource.sourceUrl}
                    target="_blank"
                    rel="noreferrer"
                  >
                    {pricingSource.sourceName}
                  </a>{" "}
                  ·{" "}
                  <a
                    href={pricingSource.officialUrl}
                    target="_blank"
                    rel="noreferrer"
                  >
                    Google 공식 요금
                    <ExternalLink size={10} />
                  </a>
                </span>
              </div>
            </>
          )}
          <p>
            <ShieldCheck size={12} />
            {tutor.settingsEnabled
              ? "키·모델과 문제별 AI 대화를 계정에 암호화해 저장하고 자동 복원합니다."
              : "키·AI 대화는 이 탭에서만 유지하며 새로고침하면 지워집니다."}
            <br />
            입력한 키의 할당량·요금 정책이 적용됩니다.
          </p>
          {tutor.connection.error && (
            <div className="gemini-error" role="alert">
              <XCircle size={14} />
              <span>{tutor.connection.error}</span>
            </div>
          )}
          {ready && (
            <button
              className="gemini-settings-done"
              onClick={() => setSettingsOpen(false)}
            >
              설정 접기
              <ChevronUp size={12} />
            </button>
          )}
        </div>
      )}
      {tutor.settingsEnabled && (
        <div className="gemini-persistence" role="status">
          <span>
            {
              {
                loading: "저장된 Gemini 설정 확인 중…",
                saving: "키·모델 암호화 저장 중…",
                saved: "키·모델이 계정에 저장됨",
                empty: "키를 연결하면 선택 모델과 함께 자동 저장됩니다.",
                error: "Gemini 설정 저장·복원 확인 필요",
              }[tutor.persistence.state]
            }
          </span>
          {tutor.persistence.error && (
            <span className="gemini-form-error">{tutor.persistence.error}</span>
          )}
          {tutor.persistence.state === "error" && (
            <button onClick={tutor.retrySettings} disabled={busy || checking}>
              설정 저장·복원 재시도
            </button>
          )}
        </div>
      )}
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
              <small>전체 CSV와 기준 풀이·정답 키는 보내지 않습니다.</small>
            </>
          )}
        </div>
      )}
      {scopedStudy && <StudyFilters filters={studyFilters} catalog={studyData.catalog} loadMock={studyData.loadMock} disabled={busy || !historyReady}
        onChange={(filters) => { setStudyFilters(filters); setStudyConflict(null); setFormError(""); }}
        onShortcut={(label, shortcut) => submit(label, undefined, { shortcut })} />}
      <div
        className="gemini-messages"
        id={`gemini-messages-${problem.id}`}
        ref={messages}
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
                {turn.studyScope ? (turn.aiRequestId ? "GPT-6 Luna" : "학습 기록") : tutor.saas ? "BigBunGi AI" : "Gemini"}
                {turn.status === "pending" && (
                  <span>
                    <SquareTerminal size={11} className="loading-prompt" />
                    {tutor.pending?.id === turn.id && tutor.pending.retrying
                      ? `${tutor.pending.keyNumber}번 키로 재시도 중…`
                      : "답변 작성 중…"}
                  </span>
                )}
              </span>
              {turn.answer && (
                <Answer text={turn.answer} onSelectProblem={onSelectProblem} />
              )}
              {turn.retryError && turn.status === "complete" && (
                <details className="gemini-key-retry">
                  <summary>{turn.keyNumber}번 API 키로 재시도했습니다.</summary>
                  <pre>{turn.retryError}</pre>
                </details>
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
            aria-label={tutor.saas ? "AI에게 질문" : "Gemini에게 질문"}
            disabled={aiUnavailable || (scopedStudy && busy)}
            rows={2}
            maxLength={4000}
            placeholder={
              ready
                ? isStudy
                  ? "학습 기록·노트·강조한 내용에 대해 질문하세요…"
                  : "현재 문제나 코드에 대해 질문하세요…"
                : aiUnavailable ? 'AI 서비스를 준비 중입니다…' : tutor.saas ? 'Google 로그인 후 질문을 보내세요…' : "키를 연결한 뒤 질문을 보내세요…"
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
              aria-label={tutor.saas ? "AI 응답 중지" : "Gemini 응답 중지"}
              onClick={tutor.cancel}
            >
              <Square size={14} />
            </button>
          ) : (
            <button
              type="submit"
              aria-label={tutor.saas ? "AI 질문 보내기" : "Gemini 질문 보내기"}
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
