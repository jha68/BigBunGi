import { lazy, memo, Suspense } from "react";

function PlainText({ text }) {
  return <pre className="plain-reading">{text}</pre>;
}
const Renderer = lazy(() => import("./Markdown.jsx").catch(() => ({ default: PlainText })));

export const Markdown = memo(function Markdown({ text }) {
  return (
    <Suspense fallback={<PlainText text={text} />}>
      <Renderer text={text} />
    </Suspense>
  );
});
