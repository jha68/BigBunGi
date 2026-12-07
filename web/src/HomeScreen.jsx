import { ArrowLeft, ArrowRight, Sparkles } from "lucide-react";
import { AITutor } from "./AITutor.jsx";
import { BrandMark } from "./Brand.jsx";
import { HOME_PROBLEM } from "./study-context.js";
import "./home.css";

export default function HomeScreen({ studyData, resumeId, mode, onModeChange, onStart }) {
  const target = resumeId || studyData.catalog[0]?.id;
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
        <div className="home-intro">
          <h1 className="home-wordmark">
            <BrandMark />
            <span>빅분기<span className="brand-dot" aria-hidden="true">.</span></span>
          </h1>
          <p className="home-subtitle">빅데이터분석기사 실기 연습실</p>
          <div className="home-actions">
            <button className="home-start" disabled={!target} onClick={() => onStart(target)}>
              {resumeId ? "문제 이어 풀기" : "첫 문제 풀기"}
              <ArrowRight size={17} aria-hidden="true" />
            </button>
            <button className="home-ai-card" aria-describedby="home-ai-description" onClick={() => onModeChange("ai")}>
              <Sparkles size={17} aria-hidden="true" /> AI 질문하기
            </button>
            <p id="home-ai-description" className="home-ai-hint">AI가 풀이 기록에서 복습할 문제를 찾고, 내 노트의 핵심을 정리해 줘요.</p>
          </div>
        </div>
      )}
    </section>
  );
}
