import { useCallback, useEffect, useRef, useState } from "react";
import { mergeMockRecords, mockRecords } from "./mock-records.js";

export default function useMockExam(initialRecords, storage, restoreServer = false) {
  const [saved, setSaved] = useState(() => {
    const local = storage.read();
    const records = restoreServer ? mockRecords(initialRecords) : mergeMockRecords(initialRecords, local);
    return { active: local.active, ...records };
  });
  const [saveError, setSaveError] = useState(false);
  const restored = useRef(initialRecords);
  const current = useRef(saved);
  const persist = useCallback((next) => {
    storage.save(next);
    setSaveError(storage.failed);
    current.current = next;
    setSaved(next);
  }, [storage]);

  const changeSaved = useCallback((change) => {
    const previous = storage.read();
    const next = change(previous);
    if (next === previous) return false;
    persist(next);
    return true;
  }, [persist, storage]);

  const finish = useCallback((id) => {
    changeSaved((previous) => {
      const attempt = previous.active;
      if (!attempt || attempt.id !== id) return previous;
      return {
        ...previous,
        active: null,
        completed: {
          ...previous.completed,
          [attempt.round]: { ...attempt, submittedAt: Math.min(Date.now(), attempt.deadline) },
        },
      };
    });
  }, [changeSaved]);

  const activeId = saved.active?.id;
  const deadline = saved.active?.deadline;
  useEffect(() => {
    if (!activeId) return;
    function expire() {
      if (Date.now() >= deadline) finish(activeId);
    }
    const timeout = setTimeout(expire, Math.max(0, deadline - Date.now()));
    document.addEventListener("visibilitychange", expire);
    return () => {
      clearTimeout(timeout);
      document.removeEventListener("visibilitychange", expire);
    };
  }, [activeId, deadline, finish]);

  useEffect(() => {
    persist(current.current);
    function refresh(event) {
      if (event.key !== storage.key || storage.failed) return;
      current.current = storage.read();
      setSaved(current.current);
    }
    function warn(event) {
      if (!storage.failed) return;
      event.preventDefault();
      event.returnValue = "";
    }
    window.addEventListener("storage", refresh);
    window.addEventListener("beforeunload", warn);
    return () => {
      window.removeEventListener("storage", refresh);
      window.removeEventListener("beforeunload", warn);
    };
  }, [persist, storage]);

  useEffect(() => {
    if (initialRecords === restored.current) return;
    restored.current = initialRecords;
    // The gate already reconciled these records with pending edits.
    persist({ ...current.current, ...mockRecords(initialRecords) });
  }, [initialRecords, persist]);

  return { saved, saveError, retrySave: () => persist(current.current), changeSaved, finish, reconciling: initialRecords !== restored.current };
}
