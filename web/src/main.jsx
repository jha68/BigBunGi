import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  ArrowDownToLine,
  ArrowLeft,
  ArrowRight,
  Bookmark,
  BookOpen,
  Check,
  CheckCheck,
  CheckCircle2,
  ChevronRight,
  Circle,
  Clock3,
  ClipboardList,
  Code2,
  Database,
  ExternalLink,
  FileCode2,
  FileSpreadsheet,
  Flag,
  FlaskConical,
  Home,
  Lightbulb,
  SquareTerminal,
  Maximize2,
  Minus,
  PanelLeftClose,
  PanelLeftOpen,
  Play,
  Plus,
  RotateCcw,
  Search,
  ShieldCheck,
  Sparkles,
  Square,
  Terminal,
  X,
  XCircle,
} from "lucide-react";
import Brand, { BrandName } from "./Brand.jsx";
import Dialog from "./Dialog.jsx";
import TabList from "./TabList.jsx";
import { CodeEditor } from "./LearningTools.jsx";
import { AIProvider, AITutor } from "./AITutor.jsx";
import PracticeNotes from "./PracticeNotes.jsx";
import DataTable from "./DataTable.jsx";
import HomeScreen from "./HomeScreen.jsx";
import MockExam from "./MockExam.jsx";
import useMockExam from "./useMockExam.js";
import RetryMark from "./RetryMark.jsx";
import { gradeNumeric, gradePrediction } from "./grading.js";
import SaaSGate, { SaaSProfile, AdSlot } from "./SaaSGate.jsx";
import ThemeToggle from "./ThemeToggle.jsx";
import ServicePage, { ServiceDialogs, ServiceLink, ServiceLinks } from "./ServicePages.jsx";
import { SERVICE_PATHS } from "../../shared/service-policy.mjs";
import { createPythonRunner } from "./python-runner.js";
import { matchesSubmission, mergeRunAnswers } from "./practice-results.js";
import { createIsolatedPythonWorker } from "./isolated-python-worker.js";
import { createPracticeWriter } from "./practice-storage.js";
import { resumePracticeId } from "./learning-state.js";
import "@fontsource-variable/inter";
import "@fontsource/instrument-serif/latin-400-italic.css";
import "@fontsource-variable/jetbrains-mono";
import "./styles.css";

const BASE = import.meta.env.BASE_URL;
const TYPE_INFO = {
  1: {
    name: "데이터 전처리",
    icon: Database,
  },
  2: {
    name: "머신러닝 모델링",
    icon: FlaskConical,
  },
  3: {
    name: "통계 분석",
    icon: BookOpen,
  },
};

async function jsonFile(path) {
  const r = await fetch(BASE + path);
  if (!r.ok)
    throw new Error(
      `자료를 불러오지 못했습니다 (${r.status}). 새로고침해 주세요.`,
    );
  return r.json();
}
const studyMockFiles = new Map();
function studyMockFile(path) {
  if (!studyMockFiles.has(path)) studyMockFiles.set(path, jsonFile(path).catch((error) => {
    studyMockFiles.delete(path);
    throw error;
  }));
  return studyMockFiles.get(path);
}

function Badge({ children, tone = "" }) {
  return <span className={`badge ${tone}`}>{children}</span>;
}
function Empty({ icon: Icon = Terminal, title, children }) {
  return (
    <div className="empty">
      <div className="empty-icon">
        <Icon size={23} />
      </div>
      <strong>{title}</strong>
      <p>{children}</p>
    </div>
  );
}
function RetryProblemDialog({ problem, onContinue, onReset }) {
  return (
    <Dialog className="retry-problem-dialog" aria-labelledby="retry-problem-title" onDismiss={onContinue}>
      <h2 id="retry-problem-title">다시 풀기</h2>
      <strong>{problem.title}</strong>
      <p>이전에 풀이한 문제입니다. 코드를 초기화하고 다시 풀까요?</p>
      <p>노트·AI 대화·제출 답안·진행도는 그대로 두고 코드만 초기화합니다.</p>
      <div>
        <button autoFocus onClick={onContinue}>
          이어서 풀기
        </button>
        <button className="retry-reset" onClick={onReset}>
          코드만 초기화
        </button>
      </div>
    </Dialog>
  );
}

function App({ initialState, onStateChange, syncControls, storageKey, examStorage, restoreServer }) {
  const [catalogData, setCatalog] = useState(null),
    [selected, setSelected] = useState(() => location.hash.slice(1) || "home");
  const catalog = catalogData ?? [];
  const [problem, setProblem] = useState(null),
    [fetchError, setFetchError] = useState("");
  const [drafts, setDrafts] = useState(initialState.drafts || {}),
    [answers, setAnswers] = useState(initialState.answers || {}),
    [notes, setNotes] = useState(initialState.notes || {}),
    [highlights, setHighlights] = useState(initialState.highlights || {}),
    [progress, setProgress] = useState(initialState.progress || {});
  const [appliedState, setAppliedState] = useState(initialState);
  const [lastPracticeId, setLastPracticeId] = useState(initialState.selected);
  if (initialState !== appliedState) {
    // The account accepted a newer revision while this editor was open.
    setAppliedState(initialState);
    setDrafts(initialState.drafts || {});
    setAnswers(initialState.answers || {});
    setNotes(initialState.notes || {});
    setHighlights(initialState.highlights || {});
    setProgress(initialState.progress || {});
    setLastPracticeId(initialState.selected);
  }
  const [workspacePane, setWorkspacePane] = useState("problem");
  const [leftTab, setLeftTab] = useState("problem"),
    [bottomTab, setBottomTab] = useState("output");
  const [aiExpanded, setAiExpanded] = useState(false);
  const [homeMode, setHomeMode] = useState("overview");
  const [mockExamView, setMockExamView] = useState(null);
  const mockExam = useMockExam(initialState.mockExam, examStorage, restoreServer);
  const { completed, retryMarks, retryMarkTimes } = mockExam.saved;
  const [retryProblem, setRetryProblem] = useState(null);
  const [solutions, setSolutions] = useState({}),
    [fileIndex, setFileIndex] = useState(0);
  const [runtime, setRuntime] = useState({
      ready: false,
      message: "Python 실행 환경 준비 중…",
    }),
    [running, setRunning] = useState(null),
    [results, setResults] = useState({});
  const [grades, setGrades] = useState({}),
    [grading, setGrading] = useState(false),
    [fontSize, setFontSize] = useState(14);
  const [search, setSearch] = useState(""),
    [reviewOnly, setReviewOnly] = useState(false),
    [navOpen, setNavOpen] = useState(false),
    [navCollapsed, setNavCollapsed] = useState(false),
    [smallScreen, setSmallScreen] = useState(
      () => matchMedia("(max-width: 960px)").matches,
    ),
    [toast, setToast] = useState(""),
    [solutionLoading, setSolutionLoading] = useState(false);
  const solutionIntent = useRef(null);
  const gradingCache = useRef(null),
    toastTimer = useRef(null);
  const navToggle = useRef(null);
  const main = useRef(null);
  const navClose = useRef(null);
  const navWasOpen = useRef(false);
  const searchInput = useRef(null);
  const reviewFilter = useRef(null);
  const navVisible = smallScreen ? navOpen : !navCollapsed;
  const inMockExam = selected === "mock-exam";
  const resumeIntent = useRef(null);
  useEffect(() => {
    const query = matchMedia("(max-width: 960px)");
    const changed = (event) => {
      setSmallScreen(event.matches);
      setNavOpen(false);
    };
    query.addEventListener("change", changed);
    return () => query.removeEventListener("change", changed);
  }, []);
  function closeNav() {
    if (smallScreen) setNavOpen(false);
    else {
      setNavCollapsed(true);
      navToggle.current?.focus();
    }
  }
  const currentCode = problem ? (drafts[selected] ?? problem.starter) : "";
  const practice = { selected, drafts, answers, results, running };
  const latestPractice = useRef(practice);
  latestPractice.current = practice;
  const notify = useCallback((text) => {
    setToast(text);
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(""), 5000);
  }, []);
  const resultBody = useRef(null);
  const problemBody = useRef(null),
    shortcutFocus = useRef(false);

  useEffect(() => {
    const switchQuestionTab = (event) => {
      if (
        !problem || navOpen ||
        !event.altKey ||
        event.ctrlKey ||
        event.metaKey ||
        event.shiftKey ||
        event.code !== "KeyQ" ||
        event.isComposing ||
        event.keyCode === 229 ||
        event.repeat ||
        event.defaultPrevented ||
        document.querySelector("dialog[open]")
      )
        return;
      event.preventDefault();
      shortcutFocus.current = true;
      setWorkspacePane("problem");
      setAiExpanded(false);
      chooseLeftTab((tab) => (tab === "ai" ? "problem" : "ai"));
    };
    document.addEventListener("keydown", switchQuestionTab);
    return () => document.removeEventListener("keydown", switchQuestionTab);
  }, [problem, navOpen]);

  useEffect(() => {
    problemBody.current?.scrollTo(0, 0);
    if (!shortcutFocus.current) return;
    shortcutFocus.current = false;
    const target =
      leftTab === "ai"
        ? problemBody.current?.querySelector(
            'textarea[aria-label="AI에게 질문"]',
          )
        : problemBody.current;
    target?.focus();
  }, [leftTab]);

  useEffect(() => {
    jsonFile("content/catalog.json")
      .then(setCatalog)
      .catch((e) => setFetchError(e.message));
    return () => clearTimeout(toastTimer.current);
  }, []);
  useEffect(() => {
    if (!navOpen) {
      if (navWasOpen.current && !document.querySelector("dialog[open]")) navToggle.current?.focus({ preventScroll: true });
      navWasOpen.current = false;
      return;
    }
    navWasOpen.current = true;
    navClose.current?.focus({ preventScroll: true });
    const handleDrawerKey = (e) => {
      if (e.isComposing || e.defaultPrevented || document.querySelector("dialog[open]")) return;
      if (e.key === "Tab") {
        const items = document.getElementById("problem-sidebar").querySelectorAll("a[href], button:enabled, input:enabled");
        const first = items[0], last = items[items.length - 1];
        if (e.shiftKey && e.target === first || !e.shiftKey && e.target === last) {
          e.preventDefault();
          (e.shiftKey ? last : first).focus();
        }
      }
      if (e.key === "Escape") {
        e.preventDefault();
        setNavOpen(false);
      }
    };
    document.addEventListener("keydown", handleDrawerKey, true);
    return () => document.removeEventListener("keydown", handleDrawerKey, true);
  }, [navOpen]);
  useEffect(() => {
    let live = true;
    setProblem(null);
    setFetchError("");
    setFileIndex(0);
    chooseLeftTab("problem");
    setAiExpanded(false);
    if (selected === "home" || selected === "mock-exam")
      return () => {
        live = false;
      };
    jsonFile(`content/problems/${selected}.json`)
      .then((p) => {
        if (live) {
          setProblem(p);
          setLastPracticeId(p.id);
        }
      })
      .catch((e) => {
        if (live) setFetchError(e.message);
      });
    return () => {
      live = false;
    };
  }, [selected]);
  useEffect(() => {
    if (!problem) return;
    if (resumeIntent.current === problem.id) {
      resumeIntent.current = null;
      return;
    }
    // Re-entering a graded problem prompts once; grading the open problem does
    // not interrupt the current attempt. Saved drafts alone remain resumable.
    if (progress[problem.id]?.passed || progress[problem.id]?.attempts > 0)
      setRetryProblem(problem);
  }, [problem?.id]);
  const practiceSnapshot = useMemo(() => ({
    drafts, answers, notes, highlights, progress,
    selected: lastPracticeId,
  }), [drafts, answers, notes, highlights, progress, lastPracticeId]);
  const writer = useMemo(() =>
    createPracticeWriter(storageKey, initialState, Boolean(syncControls.user)), [storageKey]);
  const writerLifetime = useRef(null);
  const [practiceSaveFailed, setPracticeSaveFailed] = useState(false);
  const [saveRetry, setSaveRetry] = useState(0);
  const guest = !syncControls.user;
  useEffect(() => {
    const controller = new AbortController();
    writerLifetime.current = controller;
    const warn = event => {
      if (writer.pending || (guest && writer.failed)) {
        event.preventDefault();
        event.returnValue = "";
      }
    };
    window.addEventListener("beforeunload", warn);
    return () => {
      controller.abort();
      window.removeEventListener("beforeunload", warn);
    };
  }, [writer, guest]);
  useEffect(() => {
    const { signal } = writerLifetime.current;
    const showStatus = () => {
      if (!signal.aborted) setPracticeSaveFailed(writer.failed);
    };
    writer.save(practiceSnapshot, signal).then(showStatus, showStatus);
  }, [practiceSnapshot, saveRetry, writer]);
  useEffect(() => {
    if (mockExam.reconciling) return;
    onStateChange?.({ ...practiceSnapshot, mockExam: { completed, retryMarks, retryMarkTimes } },
      problem ? { [problem.id]: problem.starter } : {});
  }, [practiceSnapshot, completed, retryMarks, retryMarkTimes, mockExam.reconciling, onStateChange, problem]);

  const runner = useMemo(() => createPythonRunner({
    base: BASE,
    createWorker: () => createIsolatedPythonWorker(BASE, __PYTHON_WORKER_VERSION__),
    onRuntime: setRuntime,
    onRunning: setRunning,
    onResult({ id, context, token }, result) {
      setResults(previous => ({ ...previous, [id]: { ...result, token } }));
      if (context) {
        const draft = latestPractice.current.drafts[id];
        setAnswers(previous => mergeRunAnswers(previous, context, draft, result));
      }
    },
    notify,
  }), [notify]);
  const needsPython = selected !== "home";
  useEffect(() => {
    if (needsPython && !runner.started) runner.start();
  }, [needsPython, runner]);
  useEffect(() => () => runner.dispose(), [runner]);

  function chooseLeftTab(tab) {
    solutionIntent.current = null;
    setSolutionLoading(false);
    setLeftTab(tab);
  }
  function select(id, { resume = false } = {}) {
    resumeIntent.current = resume ? id : null;
    setNavOpen(false);
    setWorkspacePane("problem");
    if (id === selected) {
      if (problem?.id === id) setLastPracticeId(id);
      if (!resume && problem && (progress[id]?.passed || progress[id]?.attempts > 0))
        setRetryProblem(problem);
      return;
    }
    chooseLeftTab("problem");
    setRetryProblem(null);
    setSelected(id);
    window.scrollTo({ top: 0 });
    history.replaceState(null, "", "#" + id);
  }
  function changeReviewFilter(active) {
    if (active === reviewOnly) return;
    setReviewOnly(active);
    setSearch("");
  }
  function selectHome() {
    changeReviewFilter(false);
    setHomeMode("overview");
    select("home");
  }
  function navigateMockExam(mode, round) {
    setMockExamView({ mode, round });
    window.scrollTo({ top: 0 });
  }
  function selectMockExam() {
    changeReviewFilter(false);
    navigateMockExam("list");
    select("mock-exam");
  }
  function selectType(type) {
    const problems = catalog
      .filter((problem) => problem.type === type)
      .sort((a, b) => a.number - b.number);
    const next =
      problems.find((problem) => !progress[problem.id]?.passed) || problems[0];
    changeReviewFilter(false);
    setSearch("");
    if (next) select(next.id);
  }
  function toggleRetryMark(id) {
    setProgress((previous) => {
      const record = previous[id];
      return {
        ...previous,
        [id]: { ...record, retryMarked: !record?.retryMarked },
      };
    });
  }
  async function runCode() {
    if (!problem || problem.id !== selected || runner.busy) return;
    if (runtime.ready) setBottomTab("output");
    await runner.run({
      id: selected, code: currentCode, files: problem.files,
      context: { problem, answers: answers[selected] },
    });
  }
  async function grade() {
    if (!problem || problem.id !== selected || grading || runner.busy) return;
    const result = results[selected];
    if (!result || result.code !== currentCode) {
      notify(
        "현재 코드를 먼저 실행해 주세요. 실행 후 답안을 채점할 수 있습니다.",
      );
      return;
    }
    if (result.error) {
      notify("실행 오류를 수정한 뒤 다시 실행해 주세요.");
      return;
    }
    setBottomTab("submit");
    setGrading(true);
    const submission = { id: selected, token: result.token, starter: problem.starter, answers: answers[selected] };
    try {
      if (!gradingCache.current)
        gradingCache.current = await jsonFile("content/grading.json");
      if (!matchesSubmission(submission, latestPractice.current)) {
        if (latestPractice.current.selected === selected)
          notify("코드나 답안이 바뀌었습니다. 현재 답안을 다시 채점해 주세요.");
        return;
      }
      const spec = gradingCache.current[selected];
      const evaluated =
        problem.type === 2
          ? gradePrediction(spec, result.submission)
          : gradeNumeric(spec, answers[selected] || {});
      setGrades((prev) => ({ ...prev, [selected]: { ...submission, evaluated } }));
      setProgress((prev) => ({
        ...prev,
        [selected]: {
          ...prev[selected],
          attempts: (prev[selected]?.attempts || 0) + 1,
          passed: prev[selected]?.passed || evaluated.passed,
          score: evaluated.score,
          at: new Date().toISOString(),
        },
      }));
      if (evaluated.passed && latestPractice.current.selected === selected)
        notify("정답입니다! 한 걸음 더 가까워졌어요.");
    } catch (e) {
      if (matchesSubmission(submission, latestPractice.current))
        setGrades((prev) => ({ ...prev, [selected]: { ...submission, evaluated: { error: e.message } } }));
    } finally {
      setGrading(false);
    }
  }
  async function reveal() {
    if (solutions[selected]) {
      chooseLeftTab("solution");
      return;
    }
    const intent = {};
    solutionIntent.current = intent;
    setSolutionLoading(true);
    try {
      const result = await jsonFile(`content/solutions/${selected}.json`);
      setSolutions((prev) => ({ ...prev, [selected]: result }));
      if (solutionIntent.current === intent) setLeftTab("solution");
      setProgress((prev) => ({
        ...prev,
        [selected]: { ...prev[selected], viewed: true },
      }));
    } catch (e) {
      if (solutionIntent.current === intent) notify(e.message);
    } finally {
      if (solutionIntent.current === intent) {
        solutionIntent.current = null;
        setSolutionLoading(false);
      }
    }
  }
  function downloadCode() {
    const a = document.createElement("a");
    const url = URL.createObjectURL(
      new Blob([currentCode], { type: "text/x-python;charset=utf-8" }),
    );
    a.href = url;
    a.download = `${selected}_solution.py`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  const result = running?.id === selected ? null : results[selected];
  const gradeResult = matchesSubmission(grades[selected], practice) ? grades[selected].evaluated : null;
  useEffect(() => {
    resultBody.current?.scrollTo(0, 0);
  }, [selected, bottomTab, gradeResult]);
  const solvedProblems = catalog.filter((p) => progress[p.id]?.passed);
  const solved = solvedProblems.length;
  const reviewProblems = catalog.filter(
    (p) => progress[p.id]?.retryMarked === true,
  );
  const totalProblems = catalog.length;
  const typeCounts = Object.fromEntries(
    [1, 2, 3].map((type) => [
      type,
      catalog.filter((p) => p.type === type).length,
    ]),
  );
  const kind = problem?.type || Number(selected[1]) || 1;
  const listedProblems = reviewOnly
    ? reviewProblems
    : catalog.filter((p) => p.type === kind);
  const query = search.trim().toLowerCase();
  const visible = listedProblems.filter(p =>
    [p.id, p.title, ...p.tags].join(" ").toLowerCase().includes(query),
  );
  function clearSearch() {
    setSearch("");
    searchInput.current?.focus();
  }
  const index = catalog.findIndex((p) => p.id === selected);
  const currentAnswers = answers[selected] || {};
  const activeFile = problem?.files[fileIndex] || problem?.files[0];
  const currentProgress = progress[problem?.id];
  const noteRecords = {
    practiceSaveFailed,
    notes,
    highlights,
    updateNote(id, text) {
      setNotes((previous) => ({ ...previous, [id]: text }));
    },
    appendNote(id, text) {
      setNotes((previous) => ({
        ...previous,
        [id]: [previous[id], text].filter(Boolean).join("\n\n"),
      }));
    },
    updateHighlights(id, items) {
      setHighlights((previous) => ({ ...previous, [id]: items }));
    },
  };

  return (
    <div className={`app-shell ${navCollapsed ? "sidebar-collapsed" : ""}`}>
      <button className="skip-link" hidden={navOpen} onClick={() => main.current?.focus()}>본문으로 건너뛰기</button>
      <aside
        role={navOpen ? "dialog" : undefined}
        aria-modal={navOpen || undefined}
        id="problem-sidebar"
        className={`sidebar ${navOpen ? "open" : ""}`}
        aria-label="문제 메뉴"
        aria-hidden={!navVisible}
        inert={!navVisible}
      >
        <button
          className="sidebar-close"
          ref={navClose}
          aria-label="문제 목록 닫기"
          onClick={closeNav}
        >
          <X size={19} />
        </button>
        <Brand onClick={selectHome} subtitle />
        <div className="sidebar-navigation">
          <div className="type-nav">
            <button
              className={`sidebar-home ${selected === "home" && !reviewOnly ? "active" : ""}`}
              aria-current={selected === "home" && !reviewOnly ? "page" : undefined}
              onClick={selectHome}
            >
              <Home size={17} /> 학습 홈
            </button>
            <button
              className={`sidebar-home ${inMockExam ? "active" : ""}`}
              aria-current={inMockExam ? "page" : undefined}
              onClick={selectMockExam}
            >
              <ClipboardList size={17} /> 모의시험 연습하기
            </button>
            {[1, 2, 3].map((type) => {
              const Icon = TYPE_INFO[type].icon;
              const passed = solvedProblems.filter((p) => p.type === type).length;
              const active = !reviewOnly && selected !== "home" && !inMockExam && kind === type;
              return (
                <button
                  key={type}
                  className={`type-button ${active ? "active" : ""}`}
                  aria-current={active ? "true" : undefined}
                  onClick={() => selectType(type)}
                >
                  <Icon size={18} />
                  <span>
                    <strong>작업형 {type}유형</strong>
                    <small>{TYPE_INFO[type].name}</small>
                  </span>
                  <span className="type-count">
                    {passed}
                    <em>/{typeCounts[type]}</em>
                  </span>
                </button>
              );
            })}
            <button
              ref={reviewFilter}
              className="review-filter"
              aria-pressed={reviewOnly}
              onClick={() => changeReviewFilter(!reviewOnly)}
            >
              <Bookmark size={16} aria-hidden="true" />
              다시 풀 문제
              <span className="review-count">{reviewProblems.length}</span>
            </button>
          </div>
          {((selected !== "home" && !inMockExam) || reviewOnly) && (
            <>
              <div className="question-list-heading">
                <span>{reviewOnly ? "다시 풀 문제 목록" : "문제 목록"}</span>
                <span aria-live="polite">{query ? `검색 결과 ${visible.length}개` : `${listedProblems.length}문제`}</span>
              </div>
              <div className="search-field">
                <Search size={14} />
                <input
                  ref={searchInput}
                  aria-label="문제 검색"
                  placeholder="문제 번호·제목·키워드 검색"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                />
                {search && (
                  <button aria-label="검색 지우기" onClick={clearSearch}>
                    <X size={12} />
                  </button>
                )}
              </div>
              <nav
                className="question-list"
                aria-label={reviewOnly ? "다시 풀 문제 목록" : "문제 목록"}
              >
                {visible.map((p) => (
                  <div className="question-row" key={p.id}>
                    <button
                      onClick={() => select(p.id)}
                      className={`question-link ${selected === p.id ? "selected" : ""}`}
                      aria-current={selected === p.id ? "page" : undefined}
                    >
                      <span className="question-number">
                        {reviewOnly && `${p.type}유형 `}
                        {String(p.number).padStart(2, "0")}
                      </span>
                      <span className="question-name">{p.title}</span>
                      {progress[p.id]?.passed ? (
                        <CheckCircle2 size={14} className="solved-icon" />
                      ) : selected === p.id ? (
                        <span className="current-dot" />
                      ) : (
                        <Circle size={12} className="pending-icon" />
                      )}
                    </button>
                    {(progress[p.id]?.passed || progress[p.id]?.retryMarked) && (
                      <RetryMark
                        compact
                        problemTitle={p.title}
                        marked={progress[p.id].retryMarked === true}
                        onToggle={() => {
                          if (reviewOnly) reviewFilter.current?.focus();
                          toggleRetryMark(p.id);
                        }}
                      />
                    )}
                  </div>
                ))}
                {!visible.length && (
                  <div className="no-search">
                    {reviewOnly && !listedProblems.length ? <Bookmark size={18} /> : <Search size={18} />}
                    <p>{reviewOnly && !listedProblems.length ? "다시 풀기 표시를 한 문제가 없습니다." : "검색 결과가 없습니다."}</p>
                    {query && <button onClick={clearSearch}>검색 초기화</button>}
                  </div>
                )}
              </nav>
            </>
          )}
        </div>
        <div className="sidebar-bottom">
          <SaaSProfile solved={solved} total={totalProblems} practiceSaveFailed={practiceSaveFailed} />
        </div>
      </aside>
      {smallScreen && navOpen && (
        <button
          className="nav-backdrop"
          tabIndex={-1}
          aria-label="목록 바깥 영역을 눌러 닫기"
          onClick={closeNav}
        />
      )}
      <main className="main-shell" ref={main} tabIndex={-1} inert={navOpen}>
        <header className="topbar">
          <div className="breadcrumb">
            <button
              ref={navToggle}
              className="sidebar-toggle"
              onClick={() =>
                smallScreen
                  ? setNavOpen((open) => !open)
                  : setNavCollapsed((collapsed) => !collapsed)
              }
              aria-label={navVisible ? "문제 목록 접기" : "문제 목록 열기"}
              title={navVisible ? "문제 목록 접기" : "문제 목록 열기"}
              aria-expanded={navVisible}
              aria-controls="problem-sidebar"
            >
              {navVisible ? (
                <PanelLeftClose size={19} />
              ) : (
                <PanelLeftOpen size={19} />
              )}
            </button>
            {navVisible && !smallScreen ? <span>실기 연습실</span> : <Brand onClick={selectHome} />}
            <ChevronRight size={14} />
            <strong>
              {inMockExam
                ? "모의시험"
                : selected === "home"
                ? homeMode === "ai"
                  ? "전체 학습 AI"
                  : "학습 홈"
                : `작업형 ${kind}유형`}
            </strong>
          </div>
          <ThemeToggle />
        </header>
        {(practiceSaveFailed || mockExam.saveError) && (
          <div className="sync-error" role="alert">
            {practiceSaveFailed && <span>연습 기록을 브라우저에 저장하지 못했습니다. {guest
              ? "탭을 닫기 전에 백업하거나 저장 공간을 확보해 주세요."
              : "내 프로필에서 서버 저장 상태를 확인해 주세요."}</span>}
            {mockExam.saveError && <span>모의시험 기록을 브라우저에 저장하지 못했습니다. {mockExam.saved.active || guest
              ? "이 탭을 닫기 전에 백업하거나 저장 공간을 확보해 주세요."
              : "내 프로필에서 제출 결과의 서버 저장 상태를 확인해 주세요."}</span>}
            <button onClick={syncControls.backup}>현재 기록 백업</button>
            <button onClick={() => {
              if (practiceSaveFailed) setSaveRetry(value => value + 1);
              if (mockExam.saveError) mockExam.retrySave();
            }}>브라우저에 다시 저장</button>
          </div>
        )}
        {syncControls.error && <div className="sync-error" role="alert">{syncControls.error}{!practiceSaveFailed && !mockExam.saveError && <button onClick={syncControls.backup}>현재 기록 백업</button>}<button onClick={syncControls.retry}>{syncControls.status === "conflict" ? "충돌 해결" : "다시 저장"}</button><ServiceLink href="/support">문의하기</ServiceLink></div>}
        {inMockExam ? (
          <MockExam
            load={jsonFile}
            noteRecords={noteRecords}
            records={mockExam}
            syncEnabled={Boolean(syncControls.user)}
            view={mockExamView}
            onNavigate={navigateMockExam}
            runtime={runtime}
            running={running}
            results={results}
            onRun={runner.run}
            onStop={() => runner.stop()}
            onRestartRuntime={runner.start}
            onClearResults={(prefix) =>
              setResults((previous) =>
                Object.fromEntries(
                  Object.entries(previous).filter(([id]) => !id.startsWith(prefix)),
                ),
              )
            }
          />
        ) : fetchError ? (
          <div className="fetch-error" role="alert">
            <XCircle />
            <strong>{fetchError}</strong>
            <button onClick={() => location.reload()}>다시 불러오기</button>
          </div>
        ) : selected === "home" && catalogData ? (
          <HomeScreen
            studyData={{
              catalog, notes, highlights, progress,
              syncStatus: syncControls.status,
              mockExam: mockExam.saved,
              loadMock: studyMockFile,
            }}
            resumeId={resumePracticeId(catalog, practiceSnapshot)}
            mode={homeMode}
            onModeChange={setHomeMode}
            onStart={id => {
              changeReviewFilter(false);
              select(id, { resume: true });
            }}
          />
        ) : !problem ? (
          <div className="page-loading" role="status">
            <SquareTerminal className="loading-prompt" /> 문제를 불러오고 있어요
          </div>
        ) : (
          <>
            <section className="workspace" data-pane={workspacePane} aria-label="문제풀이">
              <div className="workspace-switch" role="group" aria-label="풀이 화면 선택">
                <button aria-controls="practice-reading" aria-pressed={workspacePane === "problem"} onClick={() => setWorkspacePane("problem")}>
                  <BookOpen size={16} /> 문제·노트
                </button>
                <button aria-controls="practice-coding" aria-pressed={workspacePane === "code"} onClick={() => setWorkspacePane("code")}>
                  <Code2 size={16} /> 코드·채점
                </button>
              </div>
              <div
                id="practice-reading"
                className={`problem-panel ${aiExpanded && leftTab === "ai" ? "gemini-expanded" : ""}`}
              >
                <div className="problem-heading">
                  <div className="problem-kicker">
                    <Badge tone={`type${kind}`}>작업형 {kind}유형</Badge>
                    <span>문제 {String(problem.number).padStart(2, "0")}</span>
                    {currentProgress?.passed && (
                      <span className="solved-label">
                        <CheckCheck size={14} /> 해결 완료
                      </span>
                    )}
                    <RetryMark
                      label={currentProgress?.retryMarked ? "다시 풀 문제 해제" : "다시 풀 문제 등록"}
                      marked={currentProgress?.retryMarked === true}
                      onToggle={() => toggleRetryMark(problem.id)}
                    />
                  </div>
                  <h2>{problem.title}</h2>
                  <div className="problem-meta">
                    <span
                      className={`difficulty difficulty-${problem.difficulty}`}
                    >
                      <i />
                      <i />
                      <i /> 난이도 {problem.difficulty}
                    </span>
                    <span>
                      <Clock3 size={13} />
                      {problem.minutes}분 권장
                    </span>
                    <span>
                      <Flag size={13} />
                      {problem.points}점 형식
                    </span>
                  </div>
                </div>
                <TabList className="panel-tabs" label="문제 정보">
                  <button
                    role="tab"
                    id="practice-tab-problem" aria-controls="practice-reading-content"
                    tabIndex={leftTab === "problem" ? 0 : -1}
                    aria-selected={leftTab === "problem"}
                    className={leftTab === "problem" ? "active" : ""}
                    onClick={() => chooseLeftTab("problem")}
                  >
                    <BookOpen size={14} />
                    문제
                  </button>
                  <button
                    role="tab"
                    id="practice-tab-note" aria-controls="practice-reading-content"
                    tabIndex={leftTab === "note" ? 0 : -1}
                    aria-selected={leftTab === "note"}
                    className={leftTab === "note" ? "active" : ""}
                    onClick={() => chooseLeftTab("note")}
                  >
                    <FileCode2 size={14} />
                    노트
                  </button>
                  <button
                    role="tab"
                    id="practice-tab-ai" aria-controls="practice-reading-content"
                    tabIndex={leftTab === "ai" ? 0 : -1}
                    aria-selected={leftTab === "ai"}
                    aria-label="AI 질문"
                    aria-keyshortcuts="Alt+Q"
                    title="Alt + Q: 문제 ↔ AI 질문 전환"
                    className={
                      leftTab === "ai" ? "active gemini-tab" : "gemini-tab"
                    }
                    onClick={() => chooseLeftTab("ai")}
                  >
                    <Sparkles size={14} />
                    AI 질문
                    <small className="ai-tab-shortcut" aria-hidden="true">
                      Alt + Q로 탭 전환
                    </small>
                  </button>
                  {solutions[selected] && (
                    <button
                      role="tab"
                      id="practice-tab-solution" aria-controls="practice-reading-content"
                      tabIndex={leftTab === "solution" ? 0 : -1}
                      aria-selected={leftTab === "solution"}
                      className={leftTab === "solution" ? "active" : ""}
                      onClick={() => chooseLeftTab("solution")}
                    >
                      해설
                    </button>
                  )}
                </TabList>
                <div id="practice-reading-content" role="tabpanel" aria-labelledby={`practice-tab-${leftTab}`}
                  className={`problem-body ${leftTab === "ai" ? "gemini-mode" : ""}`}
                  ref={problemBody}
                  tabIndex={-1}
                >
                  <AITutor
                    problem={problem}
                    code={currentCode}
                    result={result}
                    hidden={leftTab !== "ai"}
                    expanded={aiExpanded && leftTab === "ai"}
                    onExpandedChange={setAiExpanded}
                  />

                  {leftTab === "problem" && (
                    <>
                      <div className="section-label">문제 설명</div>
                      <p className="scenario">{problem.scenario}</p>
                      <div className="section-label steps-heading">
                        수행 조건
                      </div>
                      <ol className="step-list">
                        {problem.steps.map((s, i) => (
                          <li key={i}>
                            <span>{i + 1}</span>
                            <p>{s}</p>
                          </li>
                        ))}
                      </ol>
                      <div className="section-label">제출 형식</div>
                      {problem.type === 2 ? (
                        <div className="submission-contract">
                          <code>submission.csv</code>
                          <p>
                            열: <code>id</code>,{" "}
                            <code>{problem.submission.prediction}</code>
                            <br />
                            평가 데이터의 모든 행을 포함하고 인덱스는 저장하지
                            않습니다.
                          </p>
                        </div>
                      ) : (
                        <div className="answer-contract">
                          {problem.fields.map((f) => (
                            <div key={f.key}>
                              <code>{f.key}</code>
                              <span>
                                {f.label}
                                <small>{f.format}</small>
                              </span>
                            </div>
                          ))}
                          <p>
                            <Code2 size={13} />
                            코드의 <code>answers</code>에 넣으면 답안에 자동
                            반영됩니다.
                          </p>
                        </div>
                      )}
                      {activeFile && (
                        <section
                          className="problem-datasets"
                          aria-label={`${activeFile.name} 데이터셋 미리보기`}
                        >
                          {problem.files.length > 1 && (
                            <div
                              className="file-switcher"
                              role="group"
                              aria-label="데이터셋 선택"
                            >
                              {problem.files.map((file, i) => (
                                <button
                                  key={file.name}
                                  className={fileIndex === i ? "active" : ""}
                                  aria-pressed={fileIndex === i}
                                  onClick={() => setFileIndex(i)}
                                >
                                  <FileSpreadsheet size={14} />
                                  {file.name}
                                </button>
                              ))}
                            </div>
                          )}
                          <div className="dataset-caption">
                            <span><FileSpreadsheet size={14} />{activeFile.name}</span>
                            <span>{activeFile.rows.toLocaleString("ko-KR")}행 · {activeFile.columns.length}열</span>
                          </div>
                          <DataTable label={activeFile.name}
                            columns={activeFile.columns.map(
                              (column) => column.name,
                            )}
                            rows={activeFile.preview}
                          />
                        </section>
                      )}
                    </>
                  )}
                  {leftTab === "note" && (
                    <PracticeNotes
                      practiceSaveFailed={practiceSaveFailed}
                      key={problem.id}
                      problem={problem}
                      value={notes[problem.id] || ""}
                      highlights={highlights[problem.id] || []}
                      onHighlightsChange={(items) =>
                        noteRecords.updateHighlights(problem.id, items)
                      }
                      onChange={(text) => noteRecords.updateNote(problem.id, text)}
                      onOpenAI={() => chooseLeftTab("ai")}
                      onAppend={(text) => noteRecords.appendNote(problem.id, text)}
                    />
                  )}
                  {leftTab === "solution" && solutions[selected] && (
                    <>
                      <div className="section-label">풀이 해설</div>
                      <p className="scenario">
                        {solutions[selected].explanation}
                      </p>
                      <div className="solution-warning">
                        <Lightbulb size={17} />
                        <p>
                          풀이를 읽은 뒤, 빈 에디터에서 다시 작성해 보세요. 다른
                          풀이도 조건과 답이 같으면 정답입니다.
                        </p>
                      </div>
                      <div className="solution-code-heading">
                        <strong>기준 풀이 · Python</strong>
                        <button
                          onClick={() => {
                            if (confirm("현재 코드를 기준 풀이로 바꿀까요?")) {
                              setDrafts((prev) => ({
                                ...prev,
                                [selected]: solutions[selected].code,
                              }));
                              notify(
                                "기준 풀이를 에디터에 넣었습니다. 실행해 결과를 확인해 보세요.",
                              );
                            }
                          }}
                        >
                          에디터에 적용
                          <ArrowRight size={13} />
                        </button>
                      </div>
                      <CodeEditor
                        key={`solution-${selected}`}
                        value={solutions[selected].code}
                        fontSize={12}
                        readOnly
                      />
                    </>
                  )}
                </div>
                <footer className="problem-footer">
                  <button onClick={reveal} disabled={solutionLoading}>
                    <BookOpen size={14} />
                    {solutionLoading ? "불러오는 중…" : "해설 보기"}
                  </button>
                  <span>직접 만든 시험형 연습문제</span>
                </footer>
              </div>
              <div className="coding-panel" id="practice-coding">
                <div className="editor-topbar">
                  <div className="file-tab">
                    <FileCode2 size={16} />
                    <strong>solution.py</strong>
                  </div>
                  <div className="editor-tools">
                    <button
                      title="글자 크기 줄이기" disabled={fontSize <= 11}
                      aria-label="코드 글자 크기 줄이기"
                      onClick={() => setFontSize((n) => Math.max(11, n - 1))}
                    >
                      <Minus size={14} />
                    </button>
                    <span>{fontSize}</span>
                    <button
                      title="글자 크기 키우기" disabled={fontSize >= 20}
                      aria-label="코드 글자 크기 키우기"
                      onClick={() => setFontSize((n) => Math.min(20, n + 1))}
                    >
                      <Plus size={14} />
                    </button>
                    <i />
                    <button title="코드 다운로드" aria-label="코드 다운로드" onClick={downloadCode}>
                      <ArrowDownToLine size={15} />
                    </button>
                    <button
                      title="코드 초기화" aria-label="코드 초기화"
                      onClick={() => {
                        if (confirm("이 문제의 코드를 처음 상태로 되돌릴까요?"))
                          setDrafts((prev) => ({
                            ...prev,
                            [selected]: problem.starter,
                          }));
                      }}
                    >
                      <RotateCcw size={15} />
                    </button>
                  </div>
                </div>
                <CodeEditor
                  key={selected}
                  value={currentCode}
                  onChange={(value) =>
                    setDrafts((prev) => ({ ...prev, [selected]: value }))
                  }
                  onRun={runCode}
                  fontSize={fontSize}
                />
                <div className="run-toolbar">
                  <div
                    className={`runtime-status ${runtime.error ? "error" : ""}`}
                    title={runtime.message}
                  >
                    <span
                      className={runtime.ready ? "ready-dot" : "loading-dot"}
                    />
                    <span data-testid="runtime-status">
                      {running ? running.stage : runtime.message}
                    </span>
                    {runtime.error && (
                      <button onClick={runner.start}>다시 시작</button>
                    )}
                  </div>
                  <span className="keyboard-hint">⌘ / Ctrl ↵</span>
                  {running ? (
                    <button
                      className="stop-button"
                      onClick={() => runner.stop()}
                    >
                      <Square size={13} />
                      중지
                    </button>
                  ) : (
                    <button
                      className="run-button"
                      data-testid="run-code"
                      disabled={!runtime.ready}
                      onClick={runCode}
                    >
                      {runtime.ready ? (
                        <Play size={14} fill="currentColor" />
                      ) : (
                        <SquareTerminal size={14} className="loading-prompt" />
                      )}
                      코드 실행
                    </button>
                  )}
                </div>
                <div className="results-panel">
                  <div className="results-tabs">
                    <TabList label="실행과 제출">
                      <button
                        role="tab"
                        id="result-tab-output" aria-controls="result-content"
                        tabIndex={bottomTab === "output" ? 0 : -1}
                        aria-selected={bottomTab === "output"}
                        className={bottomTab === "output" ? "active" : ""}
                        onClick={() => setBottomTab("output")}
                      >
                        <Terminal size={14} />
                        실행 결과
                        {result?.error && <span className="error-dot" />}
                      </button>
                      <button
                        role="tab"
                        id="result-tab-submit" aria-controls="result-content"
                        tabIndex={bottomTab === "submit" ? 0 : -1}
                        aria-selected={bottomTab === "submit"}
                        className={bottomTab === "submit" ? "active" : ""}
                        onClick={() => setBottomTab("submit")}
                      >
                        <CheckCheck size={15} />
                        답안 제출
                        {gradeResult?.passed && (
                          <CheckCircle2 size={13} className="solved-icon" />
                        )}
                      </button>
                    </TabList>
                    {result && (
                      <span
                        className={`execution-badge ${result.error ? "failed" : "success"}`}
                      >
                        {result.error ? (
                          <XCircle size={12} />
                        ) : (
                          <CheckCircle2 size={12} />
                        )}{" "}
                        {result.error
                          ? "실행 오류"
                          : `${result.duration.toFixed(2)}초`}
                      </span>
                    )}
                  </div>
                  <div id="result-content" ref={resultBody} role="tabpanel" aria-labelledby={`result-tab-${bottomTab}`} className="result-content" tabIndex={0} aria-live="polite">
                    {bottomTab === "output" &&
                      (!result ? (
                        running?.id === selected ? (
                          <Empty icon={SquareTerminal} title={running.stage}>
                            처음 사용하는 라이브러리는 준비에 시간이 걸릴 수
                            있어요.
                          </Empty>
                        ) : (
                          <Empty title="아직 실행한 코드가 없습니다">
                            코드 실행을 눌러 출력값을 확인하세요.
                          </Empty>
                        )
                      ) : (
                        <div className="console-output">
                          {result.code !== currentCode && (
                            <div className="stale-notice">
                              코드가 수정되었습니다. 아래는 이전 실행
                              결과입니다.
                            </div>
                          )}
                          {result.stdout && (
                            <>
                              <div className="console-label">STDOUT</div>
                              <pre>{result.stdout}</pre>
                            </>
                          )}
                          {result.stderr && (
                            <>
                              <div className="console-label warning-label">
                                안내 / 경고
                              </div>
                              <pre className="warning-output">
                                {result.stderr}
                              </pre>
                            </>
                          )}
                          {result.error && (
                            <>
                              <div className="console-label error-label">
                                <XCircle size={12} /> PYTHON ERROR
                              </div>
                              <pre
                                className="error-output"
                                data-testid="python-error"
                              >
                                {result.error}
                              </pre>
                            </>
                          )}
                          {result.display?.kind === "table" && (
                            <>
                              <div className="console-label">
                                결과 미리보기 · 총 {result.display.total}행
                              </div>
                              <DataTable
                                columns={result.display.columns}
                                rows={result.display.rows}
                              />
                            </>
                          )}
                          {result.display?.kind === "text" && (
                            <pre>{result.display.text}</pre>
                          )}
                          {Object.keys(result.answers || {}).length > 0 &&
                            !result.error && (
                              <div className="collected-answers">
                                <span>
                                  <Check size={13} />
                                  실행 결과의 answers 값
                                </span>
                                <pre>
                                  {JSON.stringify(result.answers, null, 2)}
                                </pre>
                              </div>
                            )}
                          {result.submission && !result.error && result.code === currentCode && (
                            <div className="submission-found">
                              <FileSpreadsheet size={20} />
                              <span>
                                <strong>submission.csv 생성 완료</strong>
                                <small>
                                  {result.submission.rows.length}행 ·{" "}
                                  {result.submission.columns.join(", ")}
                                </small>
                              </span>
                              <button onClick={() => setBottomTab("submit")}>
                                제출하기
                                <ArrowRight size={14} />
                              </button>
                            </div>
                          )}
                          {(result.plots || []).map((plot, i) => (
                            <img
                              className="result-plot"
                              key={i}
                              src={"data:image/png;base64," + plot}
                              alt={`분석 그래프 ${i + 1}`}
                            />
                          ))}
                          {!result.stdout &&
                            !result.error &&
                            !result.display &&
                            !result.submission &&
                            !Object.keys(result.answers || {}).length && (
                              <p className="no-output">
                                실행이 완료되었습니다. print()로 값을 출력하거나
                                마지막 줄에 데이터프레임을 작성해 보세요.
                              </p>
                            )}
                        </div>
                      ))}
                    {bottomTab === "submit" && (
                      <div className="answer-form">
                        {gradeResult && (
                          <div
                            className={`grade-result ${gradeResult.error ? "invalid" : gradeResult.passed ? "passed" : "retry"}`}
                            data-testid="grade-result"
                          >
                            {gradeResult.error ? (
                              <>
                                <XCircle size={17} />
                                <p>{gradeResult.error}</p>
                              </>
                            ) : (
                              <>
                                <div className="grade-result-title">
                                  {gradeResult.passed ? (
                                    <CheckCircle2 size={20} />
                                  ) : (
                                    <RotateCcw size={19} />
                                  )}
                                  <strong>
                                    {gradeResult.passed
                                      ? "잘하셨어요, 정답입니다!"
                                      : "한 번 더 도전해 볼까요?"}
                                  </strong>
                                  <span>{gradeResult.score}점</span>
                                </div>
                                <p>{gradeResult.message}</p>
                                {gradeResult.metric != null && (
                                  <div className="metric-value">
                                    {gradeResult.metricName}
                                    <strong>
                                      {gradeResult.metric.toFixed(4)}
                                    </strong>
                                    <span>
                                      기준 {gradeResult.threshold}{" "}
                                      {gradeResult.higher ? "이상" : "이하"}
                                    </span>
                                  </div>
                                )}
                                {gradeResult.details?.map((d) => (
                                  <div className="grade-detail" key={d.key}>
                                    {d.correct ? (
                                      <Check size={13} />
                                    ) : (
                                      <X size={13} />
                                    )}
                                    <span>{d.label}</span>
                                    <strong>
                                      {d.correct
                                        ? "정답"
                                        : d.formatError || `정답 ${d.expected}`}
                                    </strong>
                                  </div>
                                ))}
                              </>
                            )}
                          </div>
                        )}
                        <div className="answer-form-heading">
                          <strong>
                            {problem.type === 2
                              ? "예측 파일 제출"
                              : "최종 답안"}
                          </strong>
                          <span>
                            {problem.type === 2
                              ? "CSV 형식과 지표를 함께 확인해요"
                              : "answers에서 가져온 값을 수정할 수도 있어요"}
                          </span>
                        </div>
                        {problem.type === 2 ? (
                          <div className="prediction-submit">
                            {result?.submission && !result.error && result.code === currentCode ? (
                              <>
                                <div className="file-ready">
                                  <FileSpreadsheet size={24} />
                                  <div>
                                    <strong>submission.csv</strong>
                                    <span>
                                      {result.submission.rows.length}행 ·{" "}
                                      {result.submission.columns.join(", ")}
                                    </span>
                                  </div>
                                  <CheckCircle2 size={19} />
                                </div>
                                <DataTable
                                  columns={result.submission.columns}
                                  rows={result.submission.rows.slice(0, 5)}
                                />
                              </>
                            ) : (
                              <div className="submission-missing">
                                <FileSpreadsheet size={21} />
                                <p>
                                  코드에서 <code>submission.csv</code>를
                                  저장하고 실행하세요.
                                </p>
                              </div>
                            )}
                            <p className="grading-note">
                              {problem.submission.metric.toUpperCase()}{" "}
                              {problem.submission.threshold}{" "}
                              {problem.submission.higher ? "이상" : "이하"}이면
                              연습 기준 통과 · 실제 시험 점수와는 다릅니다.
                            </p>
                          </div>
                        ) : (
                          <div className="numeric-answers">
                            {problem.fields.map((f, i) => (
                              <label key={f.key}>
                                <span>
                                  <b>{i + 1}</b>
                                  {f.label}
                                </span>
                                <div>
                                  <input
                                    type="text"
                                    inputMode="decimal"
                                    aria-label={f.label}
                                    placeholder="답을 입력하세요"
                                    value={currentAnswers[f.key] ?? ""}
                                    onChange={(e) =>
                                      setAnswers((prev) => ({
                                        ...prev,
                                        [selected]: {
                                          ...prev[selected],
                                          [f.key]: e.target.value,
                                        },
                                      }))
                                    }
                                  />
                                  <small>{f.format}</small>
                                </div>
                              </label>
                            ))}
                          </div>
                        )}

                      </div>
                    )}
                  </div>
                  <div className="submission-bar">
                    <span>
                      <ShieldCheck size={13} />
                      {problem.type === 2
                        ? "예측값은 정답 데이터로 평가합니다"
                        : "지정된 소수 자릿수까지 반올림해 제출하세요"}
                    </span>
                    <button
                      className="grade-button"
                      data-testid="grade-code"
                      disabled={!!running || grading}
                      onClick={grade}
                    >
                      {grading ? (
                        <SquareTerminal size={14} className="loading-prompt" />
                      ) : (
                        <Check size={15} />
                      )}
                      채점하기
                    </button>
                  </div>
                </div>
              </div>
            </section>
            <div className="workspace-footer">
              <span>
                <CheckCircle2 size={13} />
                원본 기출을 복제하지 않은 합성 데이터 기반 문제입니다.
              </span>
              <div>
                <button
                  disabled={index <= 0}
                  onClick={() => select(catalog[index - 1].id)}
                >
                  <ArrowLeft size={14} />
                  이전 문제
                </button>
                <button
                  disabled={index < 0 || index >= catalog.length - 1}
                  onClick={() => select(catalog[index + 1].id)}
                >
                  다음 문제
                  <ArrowRight size={14} />
                </button>
              </div>
            </div>
          </>
        )}
        <AdSlot eligible={selected === "home" && homeMode === "overview" && !mockExam.saved.active} />
        <footer className="site-footer">
          <BrandName />
          <ServiceLinks />
        </footer>
      </main>
      {retryProblem && (
        <RetryProblemDialog
          problem={retryProblem}
          onContinue={() => setRetryProblem(null)}
          onReset={() => {
            setDrafts((previous) => ({
              ...previous,
              [retryProblem.id]: retryProblem.starter,
            }));
            setRetryProblem(null);
          }}
        />
      )}
      {toast && (
        <div className="toast" role="status" inert={navOpen}>
          <CheckCircle2 size={17} />
          <span>{toast}</span>
          <button aria-label="알림 닫기" onClick={() => setToast("")}>
            <X size={14} />
          </button>
        </div>
      )}
    </div>
  );
}

const application = SERVICE_PATHS.has(location.pathname) ? (
  <ServicePage path={location.pathname} />
) : (
  <SaaSGate>
    {(restored, onStateChange, syncControls, identity) => (
      <AIProvider
        key={identity.user?.id || "guest"}
        registerBeforeLogout={syncControls.registerBeforeLogout}
        account={identity}
      >
        <App
          key={identity.restoreVersion || 0}
          restoreServer={Boolean(identity.restoreVersion)}
          initialState={restored}
          onStateChange={onStateChange}
          syncControls={syncControls}
          storageKey={identity.storage.practice}
          examStorage={identity.examStorage}
        />
      </AIProvider>
    )}
  </SaaSGate>
);
createRoot(document.getElementById("root")).render(
  <ServiceDialogs>{application}</ServiceDialogs>,
);
