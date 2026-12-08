import { ArrowLeft, ArrowRight, Sparkles, SquareTerminal } from "lucide-react";
import { AITutor } from "./AITutor.jsx";
import { BrandLogo } from "./Brand.jsx";
import workstation from "./assets/home-workstation.webp";
import { HOME_PROBLEM } from "./study-context.js";
import "./home.css";

function HomeAction({ id, icon: Icon, title, description, onClick, disabled }) {
  return (
    <button
      type="button"
      className={`home-action ${id}`}
      aria-labelledby={`${id}-title`}
      aria-describedby={`${id}-description`}
      disabled={disabled}
      onClick={onClick}
    >
      <span className="home-action-icon"><Icon size={23} aria-hidden="true" /></span>
      <span className="home-action-copy">
        <strong id={`${id}-title`}>{title}</strong>
        <span id={`${id}-description`}>{description}</span>
      </span>
      <ArrowRight className="home-action-arrow" size={19} aria-hidden="true" />
    </button>
  );
}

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
          <header className="home-hero">
            <img className="home-art" src={workstation} width="1536" height="1024" alt="" fetchPriority="high" />
            <div className="home-intro">
              <p className="home-subject">
                <span className="home-wordmark"><BrandLogo /></span>
                빅데이터분석기사
              </p>
              <h1><em lang="en">Python</em> 실기 연습실<span aria-hidden="true">.</span></h1>
              <p className="home-summary">브라우저에서 코드를 실행하고<br />답안을 바로 채점해 보세요.</p>
            </div>
          </header>
          <div className="home-actions">
            <HomeAction
              id="home-start"
              icon={SquareTerminal}
              title={resumeProblem ? "문제 이어 풀기" : "첫 문제 풀기"}
              description={target ? `작업형 ${target.type}유형 · ${target.title}` : "연습할 문제가 없습니다."}
              disabled={!target}
              onClick={() => onStart(target.id)}
            />
            <HomeAction
              id="home-ai-card"
              icon={Sparkles}
              title="AI 질문하기"
              description="복습할 문제를 찾고, 내 노트의 핵심을 정리해요."
              onClick={() => onModeChange("ai")}
            />
          </div>
        </div>
      )}
    </section>
  );
}
