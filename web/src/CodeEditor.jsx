import { useEffect, useRef } from "react";
import { EditorView, basicSetup } from "codemirror";
import {
  indentWithTab,
  temporarilySetTabFocusMode,
} from "@codemirror/commands";
import { HighlightStyle, indentUnit, syntaxHighlighting } from "@codemirror/language";
import { EditorState, Prec } from "@codemirror/state";
import { keymap } from "@codemirror/view";
import { python } from "@codemirror/lang-python";
import { oneDarkTheme } from "@codemirror/theme-one-dark";
import { tags } from "@lezer/highlight";
import {
  completeComposedBracket,
  pythonBracketConfig,
} from "./bracket-completion.js";

const pythonHighlighting = syntaxHighlighting(HighlightStyle.define([
  { tag: [tags.keyword, tags.operatorKeyword], color: "var(--dark-blue)" },
  { tag: [tags.string, tags.special(tags.string), tags.regexp], color: "var(--color-primary)" },
  { tag: [tags.number, tags.bool, tags.atom, tags.escape], color: "var(--dark-amber)" },
  { tag: [tags.function(tags.variableName), tags.className, tags.typeName], color: "var(--dark-heading)" },
  { tag: [tags.comment, tags.meta, tags.operator, tags.punctuation], color: "var(--dark-muted)" },
]));

export default function CodeEditor({
  value,
  onChange,
  onRun,
  fontSize = 14,
  readOnly = false,
  label,
}) {
  const host = useRef(null),
    view = useRef(null),
    change = useRef(onChange),
    run = useRef(onRun);
  change.current = onChange;
  run.current = onRun;
  useEffect(() => {
    let composition = null,
      compositionVersion = 0,
      alive = true;
    view.current = new EditorView({
      doc: value,
      extensions: [
        // basicSetup binds Mod-Enter to insertBlankLine. Our run command must
        // take precedence over that keymap on Windows, Linux and macOS.
        ...(readOnly
          ? []
          : [
              indentUnit.of("    "),
              keymap.of([indentWithTab]),
              EditorView.domEventObservers({
                keydown(event, editor) {
                  // Escape can also clear a selection or dismiss completion.
                  if (event.key === "Escape" && !event.isComposing)
                    temporarilySetTabFocusMode(editor);
                },
              }),
              Prec.highest(
                keymap.of(
                  ["Mod-Enter", "Ctrl-Enter"].map((key) => ({
                    key,
                    run: () => {
                      run.current?.();
                      return true;
                    },
                    preventDefault: true,
                  })),
                ),
              ),
            ]),
        basicSetup,
        python(),
        pythonBracketConfig,
        oneDarkTheme,
        pythonHighlighting,
        EditorView.domEventHandlers({
          compositionstart(_event, editor) {
            composition = editor.state;
            compositionVersion++;
            return false;
          },
          compositionend(event, editor) {
            const before = composition,
              version = ++compositionVersion;
            composition = null;
            // Let CodeMirror flush the final IME change before comparing it
            // with the state at compositionstart. Never edit active preedit.
            queueMicrotask(() => {
              if (
                !alive ||
                version !== compositionVersion ||
                editor.compositionStarted
              )
                return;
              const transaction = completeComposedBracket(
                editor.state,
                before,
                event.data,
              );
              if (transaction) editor.dispatch(transaction);
            });
            return false;
          },
          beforeinput(event, editor) {
            // Chrome/Edge can deliver confirmed text before compositionend
            // after Korean IME input. Close the stale DOM composition before
            // CodeMirror's bracket handler sees that text. Actual IME updates
            // (insertCompositionText / isComposing) must remain untouched.
            if (
              !editor.state.readOnly &&
              !editor.contentDOM.editContext &&
              editor.compositionStarted &&
              event.inputType === "insertText" &&
              event.isComposing === false
            ) {
              editor.contentDOM.dispatchEvent(
                new CompositionEvent("compositionend", { bubbles: true }),
              );
            }
            return false;
          },
        }),
        EditorState.readOnly.of(readOnly),
        EditorView.editable.of(!readOnly),
        ...(readOnly ? [EditorView.lineWrapping] : []),
        EditorView.contentAttributes.of({
          "aria-label":
            label || (readOnly ? "Python 기준 풀이" : "Python 코드 편집기"),
          "aria-readonly": String(readOnly),
          ...(readOnly
            ? { tabindex: "0" }
            : {
                "aria-description":
                  "Tab으로 들여쓰고 Shift+Tab으로 들여쓰기를 줄입니다. 편집기 밖으로 이동하려면 Esc를 누른 뒤 Tab을 누르세요.",
              }),
          spellcheck: "false",
        }),
        EditorView.updateListener.of((update) => {
          if (update.docChanged) change.current?.(update.state.doc.toString());
        }),
      ],
      parent: host.current,
    });
    return () => {
      alive = false;
      view.current?.destroy();
    };
  }, []);
  useEffect(() => {
    const editor = view.current;
    if (editor && editor.state.doc.toString() !== value)
      editor.dispatch({
        changes: { from: 0, to: editor.state.doc.length, insert: value },
      });
  }, [value]);
  return (
    <div
      ref={host}
      className={readOnly ? "reference-code" : "code-editor"}
      style={{ "--code-font-size": `${fontSize}px` }}
    />
  );
}
