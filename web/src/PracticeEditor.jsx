import { downloadText } from "./download.js";
import {
  ArrowDownToLine,
  FileCode2,
  Minus,
  Play,
  Plus,
  RotateCcw,
  Square,
  SquareTerminal,
} from "lucide-react";
import { CodeEditor } from "./LazyCodeEditor.jsx";

export default function PracticeEditor({ problem, onChangeCode, fontSize, setFontSize, execution }) {
  const { currentCode, runtime, running, runner, runCode } = execution;
  function downloadCode() {
    downloadText(`${problem.id}_solution.py`, currentCode, "text/x-python;charset=utf-8");
  }
  return (
    <>
      <div className="editor-topbar">
        <div className="file-tab">
          <FileCode2 size={16} />
          <strong>solution.py</strong>
        </div>
        <div className="editor-tools">
          <button
            title="글자 크기 줄이기"
            disabled={fontSize <= 11}
            aria-label="코드 글자 크기 줄이기"
            onClick={() => setFontSize((n) => Math.max(11, n - 1))}
          >
            <Minus size={14} />
          </button>
          <span>{fontSize}</span>
          <button
            title="글자 크기 키우기"
            disabled={fontSize >= 20}
            aria-label="코드 글자 크기 키우기"
            onClick={() => setFontSize((n) => Math.min(20, n + 1))}
          >
            <Plus size={14} />
          </button>
          <i />
          <button title="코드 다운로드" aria-label="코드 다운로드" onClick={downloadCode}>
            <ArrowDownToLine size={15} />
          </button>
          <button
            title="코드 초기화"
            aria-label="코드 초기화"
            onClick={() => {
              if (confirm("이 문제의 코드를 처음 상태로 되돌릴까요?")) onChangeCode(problem.starter);
            }}
          >
            <RotateCcw size={15} />
          </button>
        </div>
      </div>
      <CodeEditor value={currentCode} onChange={onChangeCode} onRun={runCode} fontSize={fontSize} />
      <div className="run-toolbar">
        <div className={`runtime-status ${runtime.error ? "error" : ""}`} title={runtime.message}>
          <span className={runtime.ready ? "ready-dot" : "loading-dot"} />
          <span data-testid="runtime-status">{running ? running.stage : runtime.message}</span>
          {runtime.error && <button onClick={runner.start}>다시 시작</button>}
        </div>
        <span className="keyboard-hint">⌘ / Ctrl ↵</span>
        {running ? (
          <button className="stop-button" onClick={() => runner.stop()}>
            <Square size={13} />
            중지
          </button>
        ) : (
          <button
            className="run-button"
            data-testid="run-code"
            disabled={!runtime.ready}
            onClick={runCode}
          >
            {runtime.ready ? (
              <Play size={14} fill="currentColor" />
            ) : (
              <SquareTerminal size={14} className="loading-prompt" />
            )}
            코드 실행
          </button>
        )}
      </div>
    </>
  );
}
