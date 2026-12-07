import {
  ArrowLeft,
  ArrowRight,
  Database,
  FlaskConical,
  ClipboardList,
  BookOpen,
  Sparkles,
  Terminal,
  ArrowUpRight,
  Play,
} from "lucide-react";
import { GeminiTutor } from "./GeminiTutor.jsx";
import { HOME_PROBLEM } from "./study-context.js";
import { activeHighlights } from "./note-highlights.js";
import TerminalIllustration from "./TerminalIllustration.jsx";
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

export default function HomeScreen({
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
  managed,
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
            <GeminiTutor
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
              <div className="home-path"><Terminal size={16} aria-hidden="true" /> ~/bigbungi</div>
              <h1>빅데이터분석기사<br /><em>실기 연습실</em><i className="terminal-cursor" aria-hidden="true" /></h1>
              <p>파이썬으로 데이터를 분석하고, 코드를 실행해<br className="home-copy-break" /> 답안을 바로 채점하세요.</p>
              <button className="home-start" disabled={!nextProblem} onClick={() => onSelect(nextProblem.id)}>
                <Play size={15} aria-hidden="true" /> {solved === 0 ? "첫 문제 풀기" : solved === catalog.length ? "다시 연습하기" : "다음 문제 풀기"}
              </button>
            </div>
            <div className="home-progress" role="group" aria-label="학습 기록">
              <div className="terminal-titlebar">
                <span><Terminal size={14} aria-hidden="true" /> study.log</span>
                <i aria-hidden="true" />
              </div>
              <div className="terminal-display">
                <TerminalIllustration />
                <dl className="home-records">
                  <div><dt>완료한 문제</dt><dd>{solved} <span>/ {catalog.length}</span></dd></div>
                  <div><dt>작성한 노트</dt><dd>{noteCount}</dd></div>
                  <div><dt>강조한 내용</dt><dd>{highlightCount}</dd></div>
                </dl>
              </div>
              <div className="home-progress-line">
                <span>학습 진행률</span>
                <progress aria-label="학습 진행률" value={solved} max={catalog.length || 1} />
                <strong>{catalog.length ? Math.round(solved / catalog.length * 100) : 0}%</strong>
              </div>
            </div>
          </div>
          <div className="home-library">
            <section className="home-practice" aria-labelledby="home-practice-title">
              <div className="home-section-heading">
                <h2 id="home-practice-title">작업형 연습</h2>
                <span>총 {catalog.length}문제</span>
              </div>
              <div className="home-types">
                {TYPES.map(({ type, title, icon: Icon, description }) => {
                  const count = catalog.filter((problem) => problem.type === type).length;
                  return (
                    <button key={type} onClick={() => onSelectType(type)} disabled={!count}>
                      <span className="home-type-icon"><Icon size={19} aria-hidden="true" /></span>
                      <span className="home-entry">
                        <span className="home-entry-title"><small>{type}유형</small> <strong>{title}</strong></span>
                        <span className="home-description">{description}</span>
                      </span>
                      <span className="home-item-count">{count}문제</span>
                      <ArrowRight size={16} aria-hidden="true" />
                    </button>
                  );
                })}
              </div>
            </section>
            <section className="home-tools" aria-labelledby="home-tools-title">
              <div className="home-section-heading"><h2 id="home-tools-title">학습 도구</h2></div>
              <button className="home-mock-card" onClick={onMockExam}>
                <ClipboardList size={18} aria-hidden="true" />
                <span className="home-entry">
                  <strong>모의시험 연습하기</strong>
                  <span className="home-description">180분 동안 회차별 기출 복원 문제 풀기</span>
                </span>
                <ArrowUpRight size={16} aria-hidden="true" />
              </button>
              <button className="home-ai-card" onClick={() => onModeChange("ai")}>
                <Sparkles size={18} aria-hidden="true" />
                <span className="home-entry">
                  <strong>AI 질문하기</strong>
                  <span className="home-description">{managed ? "문제와 노트를 골라 AI와 함께 복습하기" : "설정한 키·모델로 전체 학습 기록 복습하기"}</span>
                </span>
                <ArrowUpRight size={16} aria-hidden="true" />
              </button>
            </section>
          </div>
        </>
      )}
    </section>
  );
}
