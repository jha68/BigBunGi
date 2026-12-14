import { useEffect, useMemo, useRef, useState } from "react";
import { gradeNumeric, gradePrediction } from "./grading.js";
import { createPythonRunner } from "./python-runner.js";
import { matchesSubmission } from "./practice-results.js";
import { createIsolatedPythonWorker } from "./isolated-python-worker.js";
import { BASE, jsonFile } from "./content.js";

// Practice and exams share one Python interpreter for the lifetime of the account view.
function usePythonRunner(needsPython, applyRunAnswers, notify) {
  const [runtime, setRuntime] = useState({
      ready: false,
      message: "Python 실행 환경 준비 중…",
    }),
    [running, setRunning] = useState(null),
    [results, setResults] = useState({});
  const runner = useMemo(
    () =>
      createPythonRunner({
        base: BASE,
        createWorker: () => createIsolatedPythonWorker(BASE, __PYTHON_WORKER_VERSION__),
        onRuntime: setRuntime,
        onRunning: setRunning,
        onResult({ id, context, token }, result) {
          setResults((previous) => ({ ...previous, [id]: { ...result, token } }));

          if (context) applyRunAnswers(id, context, result);
        },
        notify,
      }),
    [applyRunAnswers, notify],
  );
  useEffect(() => {
    if (needsPython && !runner.started) runner.start();
  }, [needsPython, runner]);
  useEffect(() => () => runner.dispose(), [runner]);

  function clearResults(prefix) {
    setResults((previous) =>
      Object.fromEntries(Object.entries(previous).filter(([id]) => !id.startsWith(prefix))),
    );
  }
  return { runner, runtime, running, results, clearResults };
}

export default function usePracticeExecution({ selected, problem, records, notify }) {
  const { drafts, answers } = records.snapshot;
  const { runner, runtime, running, results, clearResults } = usePythonRunner(
    selected !== "home",
    records.applyRunAnswers,
    notify,
  );
  const [bottomTab, setBottomTab] = useState("output");
  const [grades, setGrades] = useState({});
  const [grading, setGrading] = useState(false);
  const gradingCache = useRef(null);
  const currentCode = problem ? (drafts[selected] ?? problem.starter) : "";
  const practice = { selected, drafts, answers, results, running };
  const latestPractice = useRef(practice);
  latestPractice.current = practice;

  async function runCode() {
    if (!problem || problem.id !== selected || runner.busy) return;
    if (runtime.ready) setBottomTab("output");
    await runner.run({
      id: selected,
      code: currentCode,
      files: problem.files,
      context: { problem, answers: answers[selected] },
    });
  }
  async function grade() {
    if (!problem || problem.id !== selected || grading || runner.busy) return;
    const result = results[selected];
    if (!result || result.code !== currentCode) {
      notify("현재 코드를 먼저 실행해 주세요. 실행 후 답안을 채점할 수 있습니다.");
      return;
    }
    if (result.error) {
      notify("실행 오류를 수정한 뒤 다시 실행해 주세요.");
      return;
    }
    setBottomTab("submit");
    setGrading(true);
    const submission = {
      id: selected,
      token: result.token,
      starter: problem.starter,
      answers: answers[selected],
    };
    try {
      if (!gradingCache.current) gradingCache.current = await jsonFile("content/grading.json");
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
      records.recordGrade(selected, evaluated);
      if (evaluated.passed && latestPractice.current.selected === selected)
        notify("정답입니다! 한 걸음 더 가까워졌어요.");
    } catch (e) {
      if (matchesSubmission(submission, latestPractice.current))
        setGrades((prev) => ({
          ...prev,
          [selected]: { ...submission, evaluated: { error: e.message } },
        }));
    } finally {
      setGrading(false);
    }
  }
  const result = running?.id === selected ? null : results[selected];
  const gradeResult = matchesSubmission(grades[selected], practice) ? grades[selected].evaluated : null;

  return {
    currentCode,
    bottomTab,
    setBottomTab,
    grade,
    grading,
    gradeResult,
    runCode,
    result,
    runtime,
    running,
    runner,
    examRunner: {
      runtime,
      running,
      results,
      onRun: runner.run,
      onStop: () => runner.stop(),
      onRestartRuntime: runner.start,
      onClearResults: clearResults,
    },
  };
}
