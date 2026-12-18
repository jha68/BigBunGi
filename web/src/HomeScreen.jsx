import { ArrowLeft, ArrowRight, ChevronRight } from "lucide-react";
import { AITutor } from "./AITutor.jsx";
import { BrandLogo } from "./Brand.jsx";
import { HOME_PROBLEM } from "./study-context.js";
import "./home.css";

export default function HomeScreen({ studyData, resumeId, mode, onModeChange, onStart }) {
  const resumeProblem = studyData.catalog.find(problem => problem.id === resumeId);
  const target = resumeProblem || studyData.catalog[0];
  return (
    <section className={mode === "ai" ? "study-home study-chat" : "study-home home-landing"} aria-label="학습 홈">
      {mode === "ai" ? (
        <>
          <div className="home-chat-heading">
            <button onClick={() => onModeChange("overview")}>
              <ArrowLeft size={15} /> 학습 홈
            </button>
            <span>문제별 대화와 별도로 저장되는 전체 학습 대화</span>
          </div>
          <div className="home-ai-panel">
            <AITutor problem={HOME_PROBLEM} code="" result={null} studyData={studyData} />
          </div>
        </>
      ) : (
        <div className="home-overview">
          <header className="home-intro">
            <h1 className="home-wordmark"><BrandLogo /></h1>
            <p>빅데이터분석기사 실기 연습실 · 무료 베타</p>
          </header>
          <div className="home-practice">
            <div id="home-practice-context">
              {target && <p className="home-problem-meta">작업형 {target.type}유형 · {target.number}번</p>}
              <h2>{target?.title || "연습할 문제가 없습니다."}</h2>
            </div>
            <button
              className="home-start"
              type="button"
              aria-describedby="home-practice-context"
              disabled={!target}
              onClick={() => onStart(target.id)}
            >
              {resumeProblem ? "문제 이어 풀기" : "첫 문제 풀기"}
              <ArrowRight size={16} aria-hidden="true" />
            </button>
          </div>
          <button
            className="home-ai-link"
            type="button"
            aria-labelledby="home-ai-label"
            aria-describedby="home-ai-description"
            onClick={() => onModeChange("ai")}
          >
            <span className="home-ai-copy">
              <strong id="home-ai-label">AI 질문하기</strong>
              <span id="home-ai-description">풀이 기록과 노트로 복습</span>
            </span>
            <ChevronRight size={16} aria-hidden="true" />
          </button>
        </div>
      )}
    </section>
  );
}
