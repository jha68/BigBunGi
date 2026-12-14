import { useCallback, useEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  CheckCircle2,
  Code2,
  SquareTerminal,
  X,
  XCircle,
} from "lucide-react";
import { BrandName } from "./Brand.jsx";
import Dialog from "./Dialog.jsx";
import HomeScreen from "./HomeScreen.jsx";
import MockExam from "./MockExam.jsx";
import useMockExam from "./useMockExam.js";
import { AdSlot } from "./Billing.jsx";
import { ServiceLink, ServiceLinks } from "./ServicePages.jsx";
import { resumePracticeId } from "./learning-state.js";
import { jsonFile, studyMockFile } from "./content.js";
import ProblemSidebar, { TopBar, useSidebar } from "./ProblemSidebar.jsx";
import PracticeReading from "./PracticeReading.jsx";
import PracticeEditor from "./PracticeEditor.jsx";
import PracticeResults from "./PracticeResults.jsx";
import usePracticeRecords from "./usePracticeRecords.js";
import usePracticeExecution from "./usePracticeExecution.js";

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

function SaveWarnings({ records, mockExam, syncControls }) {
  const { practiceSaveFailed } = records;
  const guest = !syncControls.user;
  return (
    <>
      {(practiceSaveFailed || mockExam.saveError) && (
        <div className="sync-error" role="alert">
          {practiceSaveFailed && (
            <span>
              연습 기록을 브라우저에 저장하지 못했습니다.{" "}
              {guest
                ? "탭을 닫기 전에 백업하거나 저장 공간을 확보해 주세요."
                : "내 프로필에서 서버 저장 상태를 확인해 주세요."}
            </span>
          )}
          {mockExam.saveError && (
            <span>
              모의시험 기록을 브라우저에 저장하지 못했습니다.{" "}
              {mockExam.saved.active || guest
                ? "이 탭을 닫기 전에 백업하거나 저장 공간을 확보해 주세요."
                : "내 프로필에서 제출 결과의 서버 저장 상태를 확인해 주세요."}
            </span>
          )}
          <button onClick={syncControls.backup}>현재 기록 백업</button>
          <button
            onClick={() => {
              if (practiceSaveFailed) records.retrySave();
              if (mockExam.saveError) mockExam.retrySave();
            }}
          >
            브라우저에 다시 저장
          </button>
        </div>
      )}
      {syncControls.error && (
        <div className="sync-error" role="alert">
          {syncControls.error}
          {!practiceSaveFailed && !mockExam.saveError && (
            <button onClick={syncControls.backup}>현재 기록 백업</button>
          )}
          <button onClick={syncControls.retry}>
            {syncControls.status === "conflict" ? "충돌 해결" : "다시 저장"}
          </button>
          <ServiceLink href="/support">문의하기</ServiceLink>
        </div>
      )}
    </>
  );
}

function ProblemNavigation({ catalog, selected, select }) {
  const index = catalog.findIndex((p) => p.id === selected);
  return (
    <div className="workspace-footer">
      <span>
        <CheckCircle2 size={13} />
        원본 기출을 복제하지 않은 합성 데이터 기반 문제입니다.
      </span>
      <div>
        <button disabled={index <= 0} onClick={() => select(catalog[index - 1].id)}>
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
  );
}

function usePracticeContent(selected) {
  const [catalog, setCatalog] = useState(null);
  const [catalogError, setCatalogError] = useState("");
  const [loaded, setLoaded] = useState(null);
  const [problemError, setProblemError] = useState("");
  useEffect(() => {
    jsonFile("content/catalog.json")
      .then(setCatalog)
      .catch((error) => setCatalogError(error.message));
  }, []);
  useEffect(() => {
    let live = true;
    setLoaded(null);
    setProblemError("");
    if (selected === "home" || selected === "mock-exam") return;
    jsonFile(`content/problems/${selected}.json`)
      .then((problem) => {
        if (live) setLoaded(problem);
      })
      .catch((error) => {
        if (live) setProblemError(error.message);
      });
    return () => {
      live = false;
    };
  }, [selected]);

  // Never pair the previous problem's editor with the new problem's storage key.
  return {
    catalog,
    problem: loaded?.id === selected ? loaded : null,
    fetchError: catalogError || problemError,
  };
}

export default function App({
  initialState,
  onStateChange,
  syncControls,
  storageKey,
  examStorage,
  restoreServer,
}) {
  const [selected, setSelected] = useState(() => location.hash.slice(1) || "home");
  const { catalog: catalogData, problem, fetchError } = usePracticeContent(selected);
  const catalog = catalogData ?? [];
  const kind = problem?.type || Number(selected[1]) || 1;
  const inMockExam = selected === "mock-exam";
  const sidebar = useSidebar();
  const { navOpen, navCollapsed, changeReviewFilter } = sidebar;
  const main = useRef(null);
  const [fontSize, setFontSize] = useState(14);
  const [solutions, setSolutions] = useState({});
  const [toast, setToast] = useState("");
  const toastTimer = useRef(null);
  const notify = useCallback((text) => {
    setToast(text);
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(""), 5000);
  }, []);
  useEffect(() => () => clearTimeout(toastTimer.current), []);
  const [workspacePane, setWorkspacePane] = useState("problem");
  const [homeMode, setHomeMode] = useState("overview");
  const [mockExamView, setMockExamView] = useState(null);
  const mockExam = useMockExam(initialState.mockExam, examStorage, restoreServer);
  const [retryProblem, setRetryProblem] = useState(null);
  const resumeIntent = useRef(null);
  const records = usePracticeRecords({
    initialState,
    storageKey,
    guest: !syncControls.user,
    onStateChange,
    mockExam,
    problem,
  });
  const { snapshot, noteRecords, selectPractice } = records;
  const { notes, highlights, progress, answers } = snapshot;
  const execution = usePracticeExecution({ selected, problem, records, notify });
  const onChangeCode = (code) => records.editCode(selected, code);
  async function loadSolution(id) {
    const solution = await jsonFile(`content/solutions/${id}.json`);
    setSolutions((previous) => ({ ...previous, [id]: solution }));
    records.markViewed(id);
  }
  useEffect(() => {
    if (!problem) return;
    selectPractice(problem.id);
    if (resumeIntent.current === problem.id) {
      resumeIntent.current = null;
      return;
    }
    // Re-entering a graded problem prompts once; grading the open problem does
    // not interrupt the current attempt. Saved drafts alone remain resumable.
    if (progress[problem.id]?.passed || progress[problem.id]?.attempts > 0) setRetryProblem(problem);
  }, [problem?.id]);
  function select(id, { resume = false } = {}) {
    resumeIntent.current = resume ? id : null;
    sidebar.hideDrawer();
    setWorkspacePane("problem");
    if (id === selected) {
      if (problem?.id === id) selectPractice(id);
      if (!resume && problem && (progress[id]?.passed || progress[id]?.attempts > 0))
        setRetryProblem(problem);
      return;
    }
    setRetryProblem(null);
    setSelected(id);
    window.scrollTo({ top: 0 });
    history.replaceState(null, "", "#" + id);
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

  function renderPage() {
    if (inMockExam)
      return (
        <MockExam
          load={jsonFile}
          noteRecords={noteRecords}
          records={mockExam}
          syncEnabled={Boolean(syncControls.user)}
          view={mockExamView}
          onNavigate={navigateMockExam}
          {...execution.examRunner}
        />
      );
    if (fetchError)
      return (
        <div className="fetch-error" role="alert">
          <XCircle />
          <strong>{fetchError}</strong>
          <button onClick={() => location.reload()}>다시 불러오기</button>
        </div>
      );
    if (selected === "home" && catalogData)
      return (
        <HomeScreen
          studyData={{
            catalog,
            notes,
            highlights,
            progress,
            syncStatus: syncControls.status,
            mockExam: mockExam.saved,
            loadMock: studyMockFile,
          }}
          resumeId={resumePracticeId(catalog, snapshot)}
          mode={homeMode}
          onModeChange={setHomeMode}
          onStart={(id) => {
            changeReviewFilter(false);
            select(id, { resume: true });
          }}
        />
      );
    if (!problem)
      return (
        <div className="page-loading" role="status">
          <SquareTerminal className="loading-prompt" /> 문제를 불러오고 있어요
        </div>
      );
    return (
      <>
        <section className="workspace" data-pane={workspacePane} aria-label="문제풀이">
          <div className="workspace-switch" role="group" aria-label="풀이 화면 선택">
            <button
              aria-controls="practice-reading"
              aria-pressed={workspacePane === "problem"}
              onClick={() => setWorkspacePane("problem")}
            >
              <BookOpen size={16} /> 문제·노트
            </button>
            <button
              aria-controls="practice-coding"
              aria-pressed={workspacePane === "code"}
              onClick={() => setWorkspacePane("code")}
            >
              <Code2 size={16} /> 코드·채점
            </button>
          </div>

          <PracticeReading
            key={problem.id}
            problem={problem}
            currentProgress={progress[selected]}
            onToggleRetry={() => records.toggleRetryMark(selected)}
            noteRecords={noteRecords}
            currentCode={execution.currentCode}
            onChangeCode={onChangeCode}
            result={execution.result}
            solution={solutions[selected]}
            loadSolution={loadSolution}
            navOpen={navOpen}
            setWorkspacePane={setWorkspacePane}
            notify={notify}
          />
          <div className="coding-panel" id="practice-coding">
            <PracticeEditor
              problem={problem}
              onChangeCode={onChangeCode}
              fontSize={fontSize}
              setFontSize={setFontSize}
              execution={execution}
            />
            <PracticeResults
              problem={problem}
              currentAnswers={answers[selected] || {}}
              onAnswer={(key, value) => records.editAnswer(selected, key, value)}
              execution={execution}
            />
          </div>
        </section>
        <ProblemNavigation catalog={catalog} selected={selected} select={select} />
      </>
    );
  }

  const homeTitle = homeMode === "ai" ? "전체 학습 AI" : "학습 홈";
  const title = inMockExam ? "모의시험" : selected === "home" ? homeTitle : `작업형 ${kind}유형`;
  return (
    <div className={`app-shell ${navCollapsed ? "sidebar-collapsed" : ""}`}>
      <button className="skip-link" hidden={navOpen} onClick={() => main.current?.focus()}>
        본문으로 건너뛰기
      </button>

      <ProblemSidebar
        sidebar={sidebar}
        catalog={catalog}
        selected={selected}
        kind={kind}
        progress={progress}
        toggleRetryMark={records.toggleRetryMark}
        practiceSaveFailed={records.practiceSaveFailed}
        select={select}
        selectHome={selectHome}
        selectMockExam={selectMockExam}
      />
      <main className="main-shell" ref={main} tabIndex={-1} inert={navOpen}>
        <TopBar sidebar={sidebar} selectHome={selectHome} title={title} />
        <SaveWarnings records={records} mockExam={mockExam} syncControls={syncControls} />
        {renderPage()}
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
            records.editCode(retryProblem.id, retryProblem.starter);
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
