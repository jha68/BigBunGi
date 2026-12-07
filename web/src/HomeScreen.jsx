import {
  ArrowLeft,
  ArrowRight,
  Database,
  FlaskConical,
  ClipboardList,
  BookOpen,
  Sparkles,
  Highlighter,
} from "lucide-react";
import { GeminiTutor } from "./GeminiTutor.jsx";
import { HOME_PROBLEM } from "./study-context.js";
import { activeHighlights } from "./note-highlights.js";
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
              <span>빅데이터분석기사 실기</span>
              <h1>오늘은 무엇을 연습할까요?</h1>
              <p>유형별로 문제를 풀고, 쌓인 학습 기록을 AI와 함께 복습하세요.</p>
            </div>
            <div className="home-progress" role="group" aria-label="학습 기록">
              <div className="home-progress-heading">
                <strong>학습 진행률</strong>
                <span>{catalog.length ? Math.round((solved / catalog.length) * 100) : 0}%</span>
              </div>
              <progress aria-label="학습 진행률" value={solved} max={catalog.length || 1} />
              <dl className="home-records">
                <div>
                  <dt>완료한 문제</dt>
                  <dd>{solved} <span>/ {catalog.length}</span></dd>
                </div>
                <div>
                  <dt>작성한 노트</dt>
                  <dd>{noteCount}</dd>
                </div>
                <div>
                  <dt><Highlighter size={13} /> 강조한 내용</dt>
                  <dd>{highlightCount}</dd>
                </div>
              </dl>
            </div>
          </div>
          <section className="home-practice" aria-labelledby="home-practice-title">
            <h2 id="home-practice-title">작업형 연습</h2>
            <div className="home-types">
              {TYPES.map(({ type, title, icon: Icon, description }) => {
                const problems = catalog.filter(
                  (problem) => problem.type === type,
                );
                return (
                  <button
                    key={type}
                    onClick={() => onSelectType(type)}
                    disabled={!problems.length}
                  >
                    <div className="home-type-meta">
                      <Icon size={20} aria-hidden="true" />
                      <small>작업형 {type}유형 · {problems.length}문제</small>
                    </div>
                    <h3>{title}</h3>
                    <p>{description}</p>
                    <span className="home-type-action">
                      연습 시작 <ArrowRight size={16} aria-hidden="true" />
                    </span>
                  </button>
                );
              })}
            </div>
          </section>
          <div className="home-tools">
            <button className="home-mock-card" onClick={onMockExam}>
              <ClipboardList size={24} />
              <div>
                <h2>모의시험 연습하기</h2>
                <p>회차별 기출 복원 문제를 180분 동안 풀고 한꺼번에 제출하세요.</p>
              </div>
              <ArrowRight size={18} />
            </button>
            <button className="home-ai-card" onClick={() => onModeChange("ai")}>
              <Sparkles size={24} />
              <div>
                <h2>AI 질문하기</h2>
                <p>
                  AI에게 질문했던 문제를 찾고, 전체 노트와 형광펜 내용을 모아
                  복습하세요.
                </p>
                <small>
                  {managed ? "참고할 유형, 문제 조건, 학습 자료를 선택할 수 있습니다." : "문제별 AI와 같은 키·모델을 사용하고 대화는 별도로 저장합니다."}
                </small>
              </div>
              <ArrowRight size={18} />
            </button>
          </div>
        </>
      )}
    </section>
  );
}
