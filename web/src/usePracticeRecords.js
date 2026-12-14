import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPracticeWriter } from "./practice-storage.js";
import { mergeRunAnswers } from "./practice-results.js";

function practiceFields({
  drafts = {},
  answers = {},
  notes = {},
  highlights = {},
  progress = {},
  selected,
}) {
  return { drafts, answers, notes, highlights, progress, selected };
}

function useBrowserSave(storageKey, guest, snapshot) {
  // The lock queue and the last successful snapshot belong to the account,
  // not to a particular server revision or keystroke.
  const [writer] = useState(() => createPracticeWriter(storageKey, snapshot, !guest));
  const writerLifetime = useRef(null);
  const [practiceSaveFailed, setPracticeSaveFailed] = useState(false);
  const [saveRetry, setSaveRetry] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    writerLifetime.current = controller;
    const warn = (event) => {
      if (writer.pending || (guest && writer.failed)) {
        event.preventDefault();
        event.returnValue = "";
      }
    };
    window.addEventListener("beforeunload", warn);
    return () => {
      controller.abort();
      window.removeEventListener("beforeunload", warn);
    };
  }, [writer, guest]);
  useEffect(() => {
    const { signal } = writerLifetime.current;
    const showStatus = () => {
      if (!signal.aborted) setPracticeSaveFailed(writer.failed);
    };
    writer.save(snapshot, signal).then(showStatus, showStatus);
  }, [snapshot, saveRetry, writer]);

  return { practiceSaveFailed, retrySave: () => setSaveRetry((value) => value + 1) };
}

export default function usePracticeRecords({
  initialState,
  storageKey,
  guest,
  onStateChange,
  mockExam,
  problem,
}) {
  const [snapshot, setSnapshot] = useState(() => practiceFields(initialState));
  const [appliedState, setAppliedState] = useState(initialState);
  if (initialState !== appliedState) {
    // Apply a successful server rebase as a single snapshot before notifying the gate.
    setAppliedState(initialState);
    setSnapshot(practiceFields(initialState));
  }
  const { practiceSaveFailed, retrySave } = useBrowserSave(storageKey, guest, snapshot);
  const { completed, retryMarks, retryMarkTimes } = mockExam.saved;
  // Active exams stay on this device, including while restoring the server copy.
  useEffect(() => {
    if (mockExam.reconciling) return;
    onStateChange?.(
      { ...snapshot, mockExam: { completed, retryMarks, retryMarkTimes } },
      problem ? { [problem.id]: problem.starter } : {},
    );
  }, [snapshot, completed, retryMarks, retryMarkTimes, mockExam.reconciling, onStateChange, problem]);

  const selectPractice = useCallback((id) => {
    setSnapshot((state) => (state.selected === id ? state : { ...state, selected: id }));
  }, []);

  const applyRunAnswers = useCallback((id, context, result) => {
    setSnapshot((state) => {
      const answers = mergeRunAnswers(state.answers, context, state.drafts[id], result);
      return answers === state.answers ? state : { ...state, answers };
    });
  }, []);

  function updateProgress(id, change) {
    setSnapshot((state) => ({
      ...state,
      progress: { ...state.progress, [id]: change(state.progress[id] || {}) },
    }));
  }

  const noteRecords = useMemo(
    () => ({
      practiceSaveFailed,
      notes: snapshot.notes,
      highlights: snapshot.highlights,
      updateNote(id, text) {
        setSnapshot((state) => ({ ...state, notes: { ...state.notes, [id]: text } }));
      },
      appendNote(id, text) {
        setSnapshot((state) => ({
          ...state,
          notes: { ...state.notes, [id]: [state.notes[id], text].filter(Boolean).join("\n\n") },
        }));
      },
      updateHighlights(id, items) {
        setSnapshot((state) => ({ ...state, highlights: { ...state.highlights, [id]: items } }));
      },
    }),
    [practiceSaveFailed, snapshot.notes, snapshot.highlights],
  );

  return {
    snapshot,
    practiceSaveFailed,
    retrySave,
    noteRecords,
    selectPractice,
    applyRunAnswers,
    editCode(id, code) {
      setSnapshot((state) => ({ ...state, drafts: { ...state.drafts, [id]: code } }));
    },
    editAnswer(id, key, value) {
      setSnapshot((state) => ({
        ...state,
        answers: { ...state.answers, [id]: { ...state.answers[id], [key]: value } },
      }));
    },
    toggleRetryMark(id) {
      updateProgress(id, (record) => ({ ...record, retryMarked: !record.retryMarked }));
    },
    markViewed(id) {
      updateProgress(id, (record) => ({ ...record, viewed: true }));
    },
    recordGrade(id, evaluated) {
      const at = new Date().toISOString();
      updateProgress(id, (record) => ({
        ...record,
        at,
        attempts: (record.attempts || 0) + 1,
        passed: record.passed || evaluated.passed,
        score: evaluated.score,
      }));
    },
  };
}
