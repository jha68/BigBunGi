import { useEffect, useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  Database,
  FlaskConical,
  ClipboardList,
  BookOpen,
  Sparkles,
  Clock3,
  FileSpreadsheet,
  ArrowUpRight,
} from "lucide-react";
import { AITutor } from "./AITutor.jsx";
import { HOME_PROBLEM } from "./study-context.js";
import { activeHighlights } from "./note-highlights.js";
import DataTable from "./DataTable.jsx";
import "./home.css";

const TYPES = [
  {
    type: 1,
    title: "데이터 전처리",
    icon: Database,
    description: "조건 필터링, 결측치, 그룹 집계와 데이터 변환",
  },
  {
    type: 2,
    title: "머신러닝 모델링",
    icon: FlaskConical,
    description: "전처리부터 학습·예측·제출까지 연습하기",
  },
  {
    type: 3,
    title: "통계 분석",
    icon: BookOpen,
    description: "가설 검정과 회귀분석 결과 해석하기",
  },
];

function ProblemPreview({ problem, load }) {
  const [detail, setDetail] = useState(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    setFailed(false);
    load(`content/problems/${problem.id}.json`).then(
      data => { if (active) setDetail(data); },
      () => { if (active) setFailed(true); },
    );
    return () => { active = false; };
  }, [load, problem.id, attempt]);

  const file = detail?.files?.[0];
  return (
    <section className="problem-preview" aria-label="다음 문제 미리보기">
      <header><span className="home-label">문제 미리보기</span><code>{problem.id.toUpperCase()}</code></header>
      <h2>{problem.title}</h2>
      {file ? (
        <figure className="preview-file">
          <figcaption><FileSpreadsheet size={15} aria-hidden="true" /> {file.name}<span>{file.rows.toLocaleString("ko-KR")}행</span></figcaption>
          <DataTable label={`${file.name} 미리보기`} columns={file.columns.slice(0, 4).map(column => column.name)} rows={file.preview.slice(0, 3)} />
        </figure>
      ) : (
        <div className="preview-status" role="status">
          {failed ? <>데이터를 불러오지 못했습니다.<button onClick={() => setAttempt(n => n + 1)}>다시 불러오기</button></>
            : detail ? "이 문제에는 미리 볼 파일이 없습니다." : "데이터를 불러오는 중…"}
        </div>
      )}
      <footer><span>작업형 {problem.type}유형</span><span><Clock3 size={13} /> 권장 {problem.minutes}분</span></footer>
    </section>
  );
}

export default function HomeScreen({
  load,
  catalog,
  notes,
  highlights,
  progress,
  mode,
  onModeChange,
  onSelect,
  onSelectType,
  onMockExam,
  syncStatus,
  mockExam,
  loadMock,
}) {
  const studyData = { catalog, notes, highlights, progress, syncStatus, mockExam, loadMock };
  const noteCount = catalog.filter(({ id }) => notes[id]?.trim()).length;
  const highlightCount = catalog.reduce(
    (sum, { id }) =>
      sum + activeHighlights(notes[id] || "", highlights[id] || []).length,
    0,
  );
  const solved = catalog.filter(
    (problem) => progress[problem.id]?.passed,
  ).length;
  const nextProblem = catalog.find((problem) => !progress[problem.id]?.passed) || catalog[0];
  return (
    <section
      className={`study-home ${mode === "ai" ? "study-chat" : ""}`}
      aria-label="학습 홈"
    >
      {mode === "ai" ? (
        <>
          <div className="home-chat-heading">
            <button onClick={() => onModeChange("overview")}>
              <ArrowLeft size={15} /> 학습 홈
            </button>
            <span>문제별 대화와 별도로 저장되는 전체 학습 대화</span>
          </div>
          <div className="home-ai-panel">
            <AITutor
              problem={HOME_PROBLEM}
              code=""
              result={null}
              studyData={studyData}
              onSelectProblem={onSelect}
            />
          </div>
        </>
      ) : (
        <>
          <div className="home-overview">
            <div className="home-intro">
              <span className="home-label">빅데이터분석기사</span>
              <h1><em>Python</em><br />실기 연습실</h1>
              <p>유형별 실기 문제를 풀고, 작성한 코드를 바로 실행하고 채점하세요.</p>
              <div className="home-actions">
                <button className="home-start" disabled={!nextProblem} onClick={() => onSelect(nextProblem.id)}>
                  {solved === 0 ? "첫 문제 풀기" : solved === catalog.length ? "다시 연습하기" : "다음 문제 풀기"}
                  <ArrowRight size={16} aria-hidden="true" />
                </button>
                <button className="home-ai-card" onClick={() => onModeChange("ai")}>
                  <Sparkles size={16} aria-hidden="true" /> AI 질문하기
                </button>
              </div>
            </div>
            {nextProblem && <ProblemPreview key={nextProblem.id} problem={nextProblem} load={load} />}
          </div>
          <section className="home-practice" aria-labelledby="home-practice-title">
            <div className="home-section-heading"><h2 id="home-practice-title">작업형 연습</h2><span>총 {catalog.length}문제</span></div>
            <div className="home-types">
              {TYPES.map(({ type, title, icon: Icon, description }) => {
                const problems = catalog.filter(problem => problem.type === type);
                const count = problems.length;
                const completed = problems.filter(problem => progress[problem.id]?.passed).length;
                return (
                  <button key={type} onClick={() => onSelectType(type)} disabled={!count}>
                    <span className="home-type-meta"><Icon size={18} aria-hidden="true" />작업형 {type}유형</span>
                    <strong>{title}</strong>
                    <span className="home-description">{description}</span>
                    <span className="home-type-action"><span>완료 <b>{completed}</b> / {count}문제</span><ArrowRight size={16} aria-hidden="true" /></span>
                    <progress className="study-progress-bar" aria-hidden="true" value={completed} max={count || 1} />
                  </button>
                );
              })}
            </div>
          </section>
          <div className="home-tools">
            <section className="home-progress" aria-labelledby="home-record-title">
              <div className="home-section-heading"><h2 id="home-record-title">학습 기록</h2>
                <span>진행률 <b>{catalog.length ? Math.round(solved / catalog.length * 100) : 0}%</b></span>
              </div>
              <progress className="study-progress-bar" aria-label="학습 진행률" value={solved} max={catalog.length || 1} />
              <dl className="home-records">
                <div><dt>완료한 문제</dt><dd>{solved} <small>/ {catalog.length}</small></dd></div>
                <div><dt>작성한 노트</dt><dd>{noteCount}</dd></div>
                <div><dt>강조한 내용</dt><dd>{highlightCount}</dd></div>
              </dl>
            </section>
            <button className="home-mock-card" onClick={onMockExam}>
              <ClipboardList size={18} aria-hidden="true" />
              <span><strong>모의시험 연습하기</strong><span className="home-description">180분 동안 회차별 기출 복원 문제 풀기</span></span>
              <ArrowUpRight size={18} aria-hidden="true" />
            </button>
          </div>
        </>
      )}
    </section>
  );
}
