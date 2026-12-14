import { useEffect, useRef, useState } from "react";
import {
  BookOpen,
  CheckCheck,
  Clock3,
  FileCode2,
  Flag,
  Lightbulb,
  Sparkles,
  FileSpreadsheet,
  ArrowRight,
  Code2,
} from "lucide-react";
import { CodeEditor } from "./LazyCodeEditor.jsx";
import { AITutor } from "./AITutor.jsx";
import PracticeNotes from "./PracticeNotes.jsx";
import DataTable from "./DataTable.jsx";
import RetryMark from "./RetryMark.jsx";
import TabList, { TabButton } from "./TabList.jsx";

function ProblemDetails({ problem, fileIndex, setFileIndex }) {
  const activeFile = problem.files[fileIndex] || problem.files[0];
  return (
    <>
      <div className="section-label">문제 설명</div>
      <p className="scenario">{problem.scenario}</p>
      <div className="section-label steps-heading">수행 조건</div>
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
            열: <code>id</code>, <code>{problem.submission.prediction}</code>
            <br />
            평가 데이터의 모든 행을 포함하고 인덱스는 저장하지 않습니다.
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
            코드의 <code>answers</code>에 넣으면 답안에 자동 반영됩니다.
          </p>
        </div>
      )}
      {activeFile && (
        <section className="problem-datasets" aria-label={`${activeFile.name} 데이터셋 미리보기`}>
          {problem.files.length > 1 && (
            <div className="file-switcher" role="group" aria-label="데이터셋 선택">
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
            <span>
              <FileSpreadsheet size={14} />
              {activeFile.name}
            </span>
            <span>
              {activeFile.rows.toLocaleString("ko-KR")}행 · {activeFile.columns.length}열
            </span>
          </div>
          <DataTable
            label={activeFile.name}
            columns={activeFile.columns.map((column) => column.name)}
            rows={activeFile.preview}
          />
        </section>
      )}
    </>
  );
}

function Solution({ solution, onChangeCode, notify }) {
  function applySolution() {
    if (!confirm("현재 코드를 기준 풀이로 바꿀까요?")) return;
    onChangeCode(solution.code);
    notify("기준 풀이를 에디터에 넣었습니다. 실행해 결과를 확인해 보세요.");
  }
  return (
    <>
      <div className="section-label">풀이 해설</div>
      <p className="scenario">{solution.explanation}</p>
      <div className="solution-warning">
        <Lightbulb size={17} />
        <p>
          풀이를 읽은 뒤, 빈 에디터에서 다시 작성해 보세요. 다른 풀이도 조건과 답이 같으면 정답입니다.
        </p>
      </div>
      <div className="solution-code-heading">
        <strong>기준 풀이 · Python</strong>
        <button onClick={applySolution}>
          에디터에 적용
          <ArrowRight size={13} />
        </button>
      </div>
      <CodeEditor value={solution.code} fontSize={12} readOnly />
    </>
  );
}

export default function PracticeReading({
  problem,
  currentProgress,
  onToggleRetry,
  noteRecords,
  currentCode,
  onChangeCode,
  result,
  solution,
  loadSolution,
  navOpen,
  setWorkspacePane,
  notify,
}) {
  const [fileIndex, setFileIndex] = useState(0);
  const [leftTab, setLeftTab] = useState("problem");
  const [aiExpanded, setAiExpanded] = useState(false);
  const [solutionLoading, setSolutionLoading] = useState(false);
  const problemBody = useRef(null);
  const shortcutFocus = useRef(false);
  const solutionIntent = useRef(null);

  // A late answer can populate the cache but must never change the active tab.
  useEffect(
    () => () => {
      solutionIntent.current = null;
    },
    [],
  );
  function chooseLeftTab(tab) {
    solutionIntent.current = null;
    setSolutionLoading(false);
    setLeftTab(tab);
  }
  async function reveal() {
    if (solution) return chooseLeftTab("solution");
    const intent = {};
    solutionIntent.current = intent;
    setSolutionLoading(true);
    try {
      await loadSolution(problem.id);
      if (solutionIntent.current === intent) setLeftTab("solution");
    } catch (error) {
      if (solutionIntent.current === intent) notify(error.message);
    } finally {
      if (solutionIntent.current === intent) {
        solutionIntent.current = null;
        setSolutionLoading(false);
      }
    }
  }

  useEffect(() => {
    const switchQuestionTab = (event) => {
      if (
        navOpen ||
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
  }, [navOpen, setWorkspacePane]);

  useEffect(() => {
    problemBody.current?.scrollTo(0, 0);
    if (!shortcutFocus.current) return;
    shortcutFocus.current = false;
    const target =
      leftTab === "ai"
        ? problemBody.current?.querySelector('textarea[aria-label="AI에게 질문"]')
        : problemBody.current;
    target?.focus();
  }, [leftTab]);

  return (
    <div
      id="practice-reading"
      className={`problem-panel ${aiExpanded && leftTab === "ai" ? "gemini-expanded" : ""}`}
    >
      <div className="problem-heading">
        <div className="problem-kicker">
          <span className={`badge type${problem.type}`}>작업형 {problem.type}유형</span>
          <span>문제 {String(problem.number).padStart(2, "0")}</span>
          {currentProgress?.passed && (
            <span className="solved-label">
              <CheckCheck size={14} /> 해결 완료
            </span>
          )}
          <RetryMark
            label={currentProgress?.retryMarked ? "다시 풀 문제 해제" : "다시 풀 문제 등록"}
            marked={currentProgress?.retryMarked === true}
            onToggle={onToggleRetry}
          />
        </div>
        <h2>{problem.title}</h2>
        <div className="problem-meta">
          <span className={`difficulty difficulty-${problem.difficulty}`}>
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
        <TabButton
          id="practice-tab-problem"
          aria-controls="practice-reading-content"
          active={leftTab === "problem"}
          onClick={() => chooseLeftTab("problem")}
        >
          <BookOpen size={14} /> 문제
        </TabButton>
        <TabButton
          id="practice-tab-note"
          aria-controls="practice-reading-content"
          active={leftTab === "note"}
          onClick={() => chooseLeftTab("note")}
        >
          <FileCode2 size={14} /> 노트
        </TabButton>
        <TabButton
          id="practice-tab-ai"
          aria-controls="practice-reading-content"
          active={leftTab === "ai"}
          className="gemini-tab"
          onClick={() => chooseLeftTab("ai")}
          aria-label="AI 질문"
          aria-keyshortcuts="Alt+Q"
          title="Alt + Q: 문제 ↔ AI 질문 전환"
        >
          <Sparkles size={14} />
          AI 질문
          <small className="ai-tab-shortcut" aria-hidden="true">
            Alt + Q로 탭 전환
          </small>
        </TabButton>
        {solution && (
          <TabButton
            id="practice-tab-solution"
            aria-controls="practice-reading-content"
            active={leftTab === "solution"}
            onClick={() => chooseLeftTab("solution")}
          >
            해설
          </TabButton>
        )}
      </TabList>
      <div
        id="practice-reading-content"
        role="tabpanel"
        aria-labelledby={`practice-tab-${leftTab}`}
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
          <ProblemDetails problem={problem} fileIndex={fileIndex} setFileIndex={setFileIndex} />
        )}
        {leftTab === "note" && (
          <PracticeNotes
            problem={problem}
            noteRecords={noteRecords}
            onOpenAI={() => chooseLeftTab("ai")}
          />
        )}
        {leftTab === "solution" && solution && (
          <Solution solution={solution} onChangeCode={onChangeCode} notify={notify} />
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
  );
}
