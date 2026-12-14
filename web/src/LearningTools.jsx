import { lazy, memo, Suspense } from "react";

// Keep editing and reading possible if a chunk is offline or a deployment
// retires it while a learner has an older tab open. Never reload a draft.
function PlainEditor({ readOnly, value, onChange, onRun, label, fontSize = 14 }) {
  if (readOnly) return <pre className="plain-reading">{value}</pre>;
  return (
    <div className="code-editor plain-editor">
      <span role="status">편집기를 불러오지 못해 기본 입력창을 사용합니다.</span>
      <textarea
        aria-label={label || "Python 코드 편집기"}
        spellCheck={false}
        value={value}
        style={{ fontSize }}
        onChange={event => onChange(event.target.value)}
        onKeyDown={event => {
          if ((event.ctrlKey || event.metaKey) && event.key === "Enter" && !event.nativeEvent.isComposing) {
            event.preventDefault();
            onRun?.();
          }
        }}
      />
    </div>
  );
}

const Editor = lazy(() => import("./CodeEditor.jsx").catch(() => ({ default: PlainEditor })));
function PlainText({ text }) {
  return <pre className="plain-reading">{text}</pre>;
}
const Renderer = lazy(() => import("./Markdown.jsx").catch(() => ({ default: PlainText })));

export function CodeEditor(props) {
  return (
    <Suspense fallback={<div role="status" className={props.readOnly ? "reference-code" : "code-editor"}>편집기 준비 중…</div>}>
      <Editor {...props} />
    </Suspense>
  );
}

export const Markdown = memo(function Markdown({ text }) {
  return (
    <Suspense fallback={<PlainText text={text} />}>
      <Renderer text={text} />
    </Suspense>
  );
});
