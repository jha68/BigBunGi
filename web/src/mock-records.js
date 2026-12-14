function record(value) {
  return value && typeof value === "object" && !Array.isArray(value) ? value : {};
}

export function mockRecords(value) {
  return {
    completed: record(value?.completed),
    retryMarks: record(value?.retryMarks),
    retryMarkTimes: record(value?.retryMarkTimes),
  };
}

export function readMockExam(storageKey) {
  try {
    const value = JSON.parse(localStorage.getItem(storageKey));
    return { active: value?.active || null, ...mockRecords(value) };
  } catch {
    return { active: null, ...mockRecords() };
  }
}

export function retryEarned(retry) {
  return Math.max(0, ...[retry?.bestEarned, retry?.grade?.earned].filter(Number.isFinite));
}

export function preserveRetryScore(retry, previous) {
  const bestEarned = Math.max(retryEarned(retry), retryEarned(previous));
  return bestEarned > 0 && bestEarned !== retry?.bestEarned ? { ...retry, bestEarned } : retry;
}

export function mergeMockRecords(server, browser) {
  const remote = mockRecords(server);
  const local = mockRecords(browser);
  const completed = { ...remote.completed };
  for (const [round, attempt] of Object.entries(local.completed)) {
    const other = completed[round];
    const newer = !other || isNewerAttempt(attempt, other);
    completed[round] = mergeRetries(newer ? attempt : other, newer ? other : attempt);
  }
  const retryMarks = { ...remote.retryMarks };
  const retryMarkTimes = { ...remote.retryMarkTimes };
  for (const [round, ids] of Object.entries(local.retryMarks)) {
    const localTime = local.retryMarkTimes[round] ?? 0;
    const remoteTime = retryMarkTimes[round] ?? 0;
    if (localTime > remoteTime) {
      retryMarks[round] = ids;
      retryMarkTimes[round] = localTime;
    } else if (!localTime && !remoteTime) {
      retryMarks[round] = [...new Set([...(retryMarks[round] || []), ...ids])];
    }
  }
  return { completed, retryMarks, retryMarkTimes };
}

function mergeRetries(attempt, other) {
  if (!other || attempt?.id !== other.id || attempt === other) return attempt;
  const fallbackTime = source => Object.values(source.retries || {}).some(retry => retry.updatedAt != null)
    ? source.submittedAt ?? 0 : source.updatedAt ?? source.submittedAt ?? 0;
  // In mixed-version records a new edit to one question does not date older drafts.
  const attemptTime = fallbackTime(attempt), otherTime = fallbackTime(other);
  let retries = attempt.retries;
  for (const [id, previous] of Object.entries(other.retries || {})) {
    const current = retries?.[id];
    const usePrevious = !current || (previous.updatedAt ?? otherTime) > (current.updatedAt ?? attemptTime);
    const next = usePrevious ? preserveRetryScore(previous, current) : preserveRetryScore(current, previous);
    if (next !== current) {
      if (retries === attempt.retries) retries = { ...retries };
      retries[id] = next;
    }
  }
  return retries === attempt.retries ? attempt : { ...attempt, retries };
}

function isNewerAttempt(attempt, other) {
  if (attempt.id === other.id) return (attempt.updatedAt ?? 0) > (other.updatedAt ?? 0);
  return attempt.submittedAt > other.submittedAt || (
    attempt.submittedAt === other.submittedAt && attempt.startedAt > other.startedAt
  );
}

// Account backup, logout and the exam all need the same failed write.
// Keep it in this session only, including across a server record reload.
export function createMockStorage(key) {
  let unsaved = null;
  return {
    key,
    get failed() { return unsaved !== null; },
    read: () => unsaved ?? readMockExam(key),
    save(next) {
      try {
        localStorage.setItem(key, JSON.stringify(next));
        unsaved = null;
      } catch {
        unsaved = next;
      }
    },
  };
}

// An explicit guest import takes precedence over device timestamps for the
// selected rounds only. The in-progress exam is always local to the device.
export function reconcileImportedExam(cached, restored, entries) {
  const server = mockRecords(restored);
  const local = mockRecords(cached);
  const completed = { ...local.completed };
  const retryMarks = { ...local.retryMarks };
  const retryMarkTimes = { ...local.retryMarkTimes };
  for (const { path: [scope, field, round] } of entries) {
    if (scope !== "mockExam") continue;
    if (field === "retryMarks") {
      retryMarks[round] = server.retryMarks[round] || [];
      retryMarkTimes[round] = server.retryMarkTimes[round] || 0;
    } else if (field === "completed" || field === "retries") {
      if (server.completed[round]) completed[round] = server.completed[round];
      else delete completed[round];
    }
  }
  return { ...cached, completed, retryMarks, retryMarkTimes };
}
