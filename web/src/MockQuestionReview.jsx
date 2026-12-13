import { useRef, useState } from "react";
import { BookOpen, FileCode2, Sparkles } from "lucide-react";
import { AITutor } from "./AITutor.jsx";
import MockQuestionSolution from "./MockQuestionSolution.jsx";
import TabList from "./TabList.jsx";
import PracticeNotes from "./PracticeNotes.jsx";

const TABS = [
  { id: "solution", label: "풀이", icon: BookOpen },
  { id: "ai", label: "AI 질문", icon: Sparkles },
  { id: "note", label: "노트", icon: FileCode2 },
];

export default function MockQuestionReview({
  problem, round, questionNumber, grade, submittedCode, gradingSpec, noteRecords,
  retry, updateRetry, runner, runId,
}) {
  const [tab, setTab] = useState("solution");
  const [expanded, setExpanded] = useState(false);
  const [retrying, setRetrying] = useState(Boolean(retry));
  const tabList = useRef(null);
  const { id } = problem;
  const code = submittedCode || "";
  const aiExpanded = tab === "ai" && expanded;
  const examReview = {
    round,
    questionNumber,
    earnedPoints: grade.earned,
    availablePoints: problem.points,
    answers: grade.details,
    referenceCode: gradingSpec.code,
    submissionError: grade.error,
    ...(grade.metric != null && {
      prediction: {
        metric: grade.metricName,
        value: grade.metric,
        threshold: grade.threshold,
        higher: grade.higher,
      },
    }),
  };

  return (
    <div className="mock-question-review">
      {!aiExpanded && (
        <TabList className="panel-tabs mock-review-tabs" label={`${questionNumber}번 복습`} listRef={tabList}>
          {TABS.map(({ id: name, label, icon: Icon }) => (
            <button key={name} id={`${id}-tab-${name}`} type="button" role="tab"
              aria-selected={tab === name} aria-controls={`${id}-panel-${name}`}
              tabIndex={tab === name ? 0 : -1}
              className={[tab === name && "active", name === "ai" && "gemini-tab"].filter(Boolean).join(" ")}
              onClick={() => setTab(name)}>
              <Icon size={15} /> {label}
            </button>
          ))}
        </TabList>
      )}
      <div id={`${id}-panel-solution`} role="tabpanel" aria-labelledby={`${id}-tab-solution`}
        className="mock-review-body" hidden={tab !== "solution"}>
        {tab === "solution" && (
          <MockQuestionSolution
            problem={problem}
            grade={grade}
            submittedCode={submittedCode}
            gradingSpec={gradingSpec}
            retry={retry}
            updateRetry={updateRetry}
            retrying={retrying}
            onRetryingChange={setRetrying}
            runner={runner}
            runId={runId}
          />
        )}
      </div>
      <div id={`${id}-panel-ai`} role="tabpanel" aria-label="AI 질문" hidden={tab !== "ai"}
        className={`mock-review-ai${aiExpanded ? " gemini-expanded" : ""}`}>
        <AITutor problem={problem} code={code} result={null} examReview={examReview}
          hidden={tab !== "ai"} expanded={aiExpanded} onExpandedChange={setExpanded} />
      </div>
      <div id={`${id}-panel-note`} role="tabpanel" aria-labelledby={`${id}-tab-note`}
        className="mock-review-body" hidden={tab !== "note"}>
        {tab === "note" && (
          <PracticeNotes problem={problem}
            practiceSaveFailed={noteRecords.practiceSaveFailed}
            value={noteRecords.notes[id] || ""}
            highlights={noteRecords.highlights[id] || []}
            onHighlightsChange={(items) => noteRecords.updateHighlights(id, items)}
            onChange={(value) => noteRecords.updateNote(id, value)}
            onAppend={(value) => noteRecords.appendNote(id, value)}
            onOpenAI={() => {
              setTab("ai");
              tabList.current.children[1]?.focus();
            }} />
        )}
      </div>
    </div>
  );
}
