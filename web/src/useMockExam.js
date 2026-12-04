import { useCallback, useEffect, useRef, useState } from "react";
import { MOCK_STORAGE, mergeMockRecords, mockRecords, readMockExam } from "./mock-records.js";

export default function useMockExam(initialRecords, storageKey = MOCK_STORAGE, restoreServer = false) {
  const [saved, setSaved] = useState(() => {
    const local = readMockExam(storageKey);
    const records = restoreServer ? mockRecords(initialRecords) : mergeMockRecords(initialRecords, local);
    return { active: local.active, ...records };
  });
  const [saveError, setSaveError] = useState(false);
  const restored = useRef(initialRecords);
  const current = useRef(saved);
  const storageFailed = useRef(false);
  const persist = useCallback((next) => {
    try {
      localStorage.setItem(storageKey, JSON.stringify(next));
      storageFailed.current = false;
    } catch {
      storageFailed.current = true;
    }
    setSaveError(storageFailed.current);
    current.current = next;
    setSaved(next);
  }, [storageKey]);

  const changeSaved = useCallback((change) => {
    const previous = storageFailed.current ? current.current : readMockExam(storageKey);
    const next = change(previous);
    if (next === previous) return false;
    persist(next);
    return true;
  }, [persist, storageKey]);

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
      if (event.key !== storageKey || storageFailed.current) return;
      current.current = readMockExam(storageKey);
      setSaved(current.current);
    }
    window.addEventListener("storage", refresh);
    return () => window.removeEventListener("storage", refresh);
  }, [persist]);

  useEffect(() => {
    if (initialRecords === restored.current) return;
    restored.current = initialRecords;
    // The gate already reconciled these records with pending edits.
    persist({ ...current.current, ...mockRecords(initialRecords) });
  }, [initialRecords, persist]);

  return { saved, saveError, changeSaved, finish, reconciling: initialRecords !== restored.current };
}
