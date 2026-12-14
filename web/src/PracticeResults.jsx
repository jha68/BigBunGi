import { useEffect, useRef } from "react";
import {
  ArrowRight,
  Check,
  CheckCheck,
  CheckCircle2,
  FileSpreadsheet,
  RotateCcw,
  ShieldCheck,
  SquareTerminal,
  Terminal,
  X,
  XCircle,
} from "lucide-react";
import TabList, { TabButton } from "./TabList.jsx";
import DataTable from "./DataTable.jsx";

function Empty({ icon: Icon = Terminal, title, children }) {
  return (
    <div className="empty">
      <div className="empty-icon">
        <Icon size={23} />
      </div>
      <strong>{title}</strong>
      <p>{children}</p>
    </div>
  );
}
function ConsoleOutput({ result, currentCode, running, submission, onSubmitTab }) {
  if (!result)
    return running ? (
      <Empty icon={SquareTerminal} title={running.stage}>
        처음 사용하는 라이브러리는 준비에 시간이 걸릴 수 있어요.
      </Empty>
    ) : (
      <Empty title="아직 실행한 코드가 없습니다">코드 실행을 눌러 출력값을 확인하세요.</Empty>
    );
  return (
    <div className="console-output">
      {result.code !== currentCode && (
        <div className="stale-notice">코드가 수정되었습니다. 아래는 이전 실행 결과입니다.</div>
      )}
      {result.stdout && (
        <>
          <div className="console-label">STDOUT</div>
          <pre>{result.stdout}</pre>
        </>
      )}
      {result.stderr && (
        <>
          <div className="console-label warning-label">안내 / 경고</div>
          <pre className="warning-output">{result.stderr}</pre>
        </>
      )}
      {result.error && (
        <>
          <div className="console-label error-label">
            <XCircle size={12} /> PYTHON ERROR
          </div>
          <pre className="error-output" data-testid="python-error">
            {result.error}
          </pre>
        </>
      )}
      {result.display?.kind === "table" && (
        <>
          <div className="console-label">결과 미리보기 · 총 {result.display.total}행</div>
          <DataTable columns={result.display.columns} rows={result.display.rows} />
        </>
      )}
      {result.display?.kind === "text" && <pre>{result.display.text}</pre>}
      {Object.keys(result.answers || {}).length > 0 && !result.error && (
        <div className="collected-answers">
          <span>
            <Check size={13} />
            실행 결과의 answers 값
          </span>
          <pre>{JSON.stringify(result.answers, null, 2)}</pre>
        </div>
      )}
      {submission && (
        <div className="submission-found">
          <FileSpreadsheet size={20} />
          <span>
            <strong>submission.csv 생성 완료</strong>
            <small>
              {submission.rows.length}행 · {submission.columns.join(", ")}
            </small>
          </span>
          <button onClick={onSubmitTab}>
            제출하기
            <ArrowRight size={14} />
          </button>
        </div>
      )}
      {(result.plots || []).map((plot, i) => (
        <img
          className="result-plot"
          key={i}
          src={"data:image/png;base64," + plot}
          alt={`분석 그래프 ${i + 1}`}
        />
      ))}
      {!result.stdout &&
        !result.stderr &&
        !result.plots?.length &&
        !result.error &&
        !result.display &&
        !result.submission &&
        !Object.keys(result.answers || {}).length && (
          <p className="no-output">
            실행이 완료되었습니다. print()로 값을 출력하거나 마지막 줄에 데이터프레임을 작성해 보세요.
          </p>
        )}
    </div>
  );
}

function GradeSummary({ gradeResult }) {
  return (
    <div
      className={`grade-result ${gradeResult.error ? "invalid" : gradeResult.passed ? "passed" : "retry"}`}
      data-testid="grade-result"
    >
      {gradeResult.error ? (
        <>
          <XCircle size={17} />
          <p>{gradeResult.error}</p>
        </>
      ) : (
        <>
          <div className="grade-result-title">
            {gradeResult.passed ? <CheckCircle2 size={20} /> : <RotateCcw size={19} />}
            <strong>{gradeResult.passed ? "잘하셨어요, 정답입니다!" : "한 번 더 도전해 볼까요?"}</strong>
            <span>{gradeResult.score}점</span>
          </div>
          <p>{gradeResult.message}</p>
          {gradeResult.metric != null && (
            <div className="metric-value">
              {gradeResult.metricName}
              <strong>{gradeResult.metric.toFixed(4)}</strong>
              <span>
                기준 {gradeResult.threshold} {gradeResult.higher ? "이상" : "이하"}
              </span>
            </div>
          )}
          {gradeResult.details?.map((d) => (
            <div className="grade-detail" key={d.key}>
              {d.correct ? <Check size={13} /> : <X size={13} />}
              <span>{d.label}</span>
              <strong>{d.correct ? "정답" : d.formatError || `정답 ${d.expected}`}</strong>
            </div>
          ))}
        </>
      )}
    </div>
  );
}

function AnswerForm({ problem, currentAnswers, onAnswer, gradeResult, submission }) {
  return (
    <div className="answer-form">
      {gradeResult && <GradeSummary gradeResult={gradeResult} />}
      <div className="answer-form-heading">
        <strong>{problem.type === 2 ? "예측 파일 제출" : "최종 답안"}</strong>
        <span>
          {problem.type === 2
            ? "CSV 형식과 지표를 함께 확인해요"
            : "answers에서 가져온 값을 수정할 수도 있어요"}
        </span>
      </div>
      {problem.type === 2 ? (
        <div className="prediction-submit">
          {submission ? (
            <>
              <div className="file-ready">
                <FileSpreadsheet size={24} />
                <div>
                  <strong>submission.csv</strong>
                  <span>
                    {submission.rows.length}행 · {submission.columns.join(", ")}
                  </span>
                </div>
                <CheckCircle2 size={19} />
              </div>
              <DataTable columns={submission.columns} rows={submission.rows.slice(0, 5)} />
            </>
          ) : (
            <div className="submission-missing">
              <FileSpreadsheet size={21} />
              <p>
                코드에서 <code>submission.csv</code>를 저장하고 실행하세요.
              </p>
            </div>
          )}
          <p className="grading-note">
            {problem.submission.metric.toUpperCase()} {problem.submission.threshold}{" "}
            {problem.submission.higher ? "이상" : "이하"}이면 연습 기준 통과 · 실제 시험 점수와는
            다릅니다.
          </p>
        </div>
      ) : (
        <div className="numeric-answers">
          {problem.fields.map((f, i) => (
            <label key={f.key}>
              <span>
                <b>{i + 1}</b>
                {f.label}
              </span>
              <div>
                <input
                  type="text"
                  inputMode="decimal"
                  aria-label={f.label}
                  placeholder="답을 입력하세요"
                  value={currentAnswers[f.key] ?? ""}
                  onChange={(event) => onAnswer(f.key, event.target.value)}
                />
                <small>{f.format}</small>
              </div>
            </label>
          ))}
        </div>
      )}
    </div>
  );
}

export default function PracticeResults({ problem, currentAnswers, onAnswer, execution }) {
  const { currentCode, result, running, gradeResult, grade, grading, bottomTab, setBottomTab } =
    execution;
  const submission = result && !result.error && result.code === currentCode ? result.submission : null;
  const resultBody = useRef(null);
  useEffect(() => {
    resultBody.current?.scrollTo(0, 0);
  }, [problem.id, bottomTab, gradeResult]);
  return (
    <div className="results-panel">
      <div className="results-tabs">
        <TabList label="실행과 제출">
          <TabButton
            id="result-tab-output"
            aria-controls="result-content"
            active={bottomTab === "output"}
            onClick={() => setBottomTab("output")}
          >
            <Terminal size={14} />
            실행 결과
            {result?.error && <span className="error-dot" />}
          </TabButton>
          <TabButton
            id="result-tab-submit"
            aria-controls="result-content"
            active={bottomTab === "submit"}
            onClick={() => setBottomTab("submit")}
          >
            <CheckCheck size={15} />
            답안 제출
            {gradeResult?.passed && <CheckCircle2 size={13} className="solved-icon" />}
          </TabButton>
        </TabList>
        {result && (
          <span className={`execution-badge ${result.error ? "failed" : "success"}`}>
            {result.error ? <XCircle size={12} /> : <CheckCircle2 size={12} />}{" "}
            {result.error ? "실행 오류" : `${result.duration.toFixed(2)}초`}
          </span>
        )}
      </div>
      <div
        id="result-content"
        ref={resultBody}
        role="tabpanel"
        aria-labelledby={`result-tab-${bottomTab}`}
        className="result-content"
        tabIndex={0}
        aria-live="polite"
      >
        {bottomTab === "output" ? (
          <ConsoleOutput
            result={result}
            currentCode={currentCode}
            running={running?.id === problem.id ? running : null}
            submission={submission}
            onSubmitTab={() => setBottomTab("submit")}
          />
        ) : (
          <AnswerForm
            problem={problem}
            gradeResult={gradeResult}
            currentAnswers={currentAnswers}
            onAnswer={onAnswer}
            submission={submission}
          />
        )}
      </div>
      <div className="submission-bar">
        <span>
          <ShieldCheck size={13} />
          {problem.type === 2
            ? "예측값은 정답 데이터로 평가합니다"
            : "지정된 소수 자릿수까지 반올림해 제출하세요"}
        </span>
        <button
          className="grade-button"
          data-testid="grade-code"
          disabled={!!running || grading}
          onClick={grade}
        >
          {grading ? <SquareTerminal size={14} className="loading-prompt" /> : <Check size={15} />}
          채점하기
        </button>
      </div>
    </div>
  );
}
