// Shared, deliberately limited patch format. Never accepts account or billing fields.
const problem = /^(t[123]-\d{2}|r\d{2}-\d{2})$/;
const safe = key => typeof key === "string" && /^[\w-]{1,128}$/.test(key) && !["__proto__", "prototype", "constructor"].includes(key);
export const equal = (a, b) => JSON.stringify(stable(a)) === JSON.stringify(stable(b));
export function stable(value) {
  return Array.isArray(value) ? value.map(stable) : value && typeof value === "object"
    ? Object.fromEntries(Object.keys(value).sort().map(key => [key, stable(value[key])])) : value;
}
export const box = value => value === undefined ? { exists: false } : { exists: true, value };
export const pathKey = path => JSON.stringify(path);
export function validPath(path) {
  if (!Array.isArray(path) || !path.every(safe)) return false;
  if (["drafts", "notes", "highlights"].includes(path[0])) return path.length === 2 && problem.test(path[1]);
  if (["answers", "progress"].includes(path[0])) return path.length === 3 && /^t[123]-\d{2}$/.test(path[1]);
  if (path[0] !== "mockExam" || !/^(?:[2-9]|1[0-2])$/.test(path[2])) return false;
  if (path[1] === "completed") return path.length === 3;
  if (path[1] === "retries") return [6,7].includes(path.length) && /^r\d{2}-\d{2}$/.test(path[4]) &&
    Number(path[4].slice(1,3)) === Number(path[2]) &&
    (path.length === 7 ? ["answers", "files"].includes(path[5]) : ["code", "grade", "bestEarned"].includes(path[5]));
  return path[1] === "retryMarks" && path.length === 4 && /^r\d{2}-\d{2}$/.test(path[3]) && Number(path[3].slice(1,3)) === Number(path[2]);
}
// Compare the submitted attempt independently of clock changes and subsequent retries.
function submittedAttempt({ retries, updatedAt, ...submitted }) {
  return submitted;
}

export function learningEntries(state = {}) {
  const entries = [];
  for (const field of ["drafts", "notes", "highlights", "answers", "progress"]) {
    for (const [id, value] of Object.entries(state[field] || {})) {
      if (["answers", "progress"].includes(field)) {
        for (const [key, item] of Object.entries(value || {})) entries.push({ path: [field, id, key], after: box(item) });
      } else entries.push({ path: [field, id], after: box(value) });
    }
  }
  for (const [round, value] of Object.entries(state.mockExam?.completed || {})) {
    entries.push({ path: ["mockExam", "completed", round], after: box(submittedAttempt(value)) });
    for (const [id, retry] of Object.entries(value.retries || {})) {
      for (const [field, item] of Object.entries(retry)) {
        if (["answers", "files"].includes(field)) {
          for (const [key, answer] of Object.entries(item || {}))
            entries.push({ path: ["mockExam", "retries", round, value.id, id, field, key], after: box(answer) });
        } else entries.push({ path: ["mockExam", "retries", round, value.id, id, field], after: box(item) });
      }
    }
  }
  for (const [round, ids] of Object.entries(state.mockExam?.retryMarks || {}))
    for (const id of ids) entries.push({ path: ["mockExam", "retryMarks", round, id], after: box(true) });
  return entries.filter(entry => validPath(entry.path));
}
export function learningDiff(before, after, defaults = {}) {
  const a = new Map(learningEntries(before).map(entry => [pathKey(entry.path), entry]));
  const b = new Map(learningEntries(after).map(entry => [pathKey(entry.path), entry]));
  return [...new Set([...a.keys(), ...b.keys()])].flatMap(key => {
    const path = (a.get(key) || b.get(key)).path;
    // Replacing an exam attempt retires its old retry fields without importing
    // deletions against a different attempt in the account.
    if (path[0] === "mockExam" && path[1] === "retries" && after.mockExam?.completed?.[path[2]]?.id !== path[3]) return [];
    let previous = a.get(key)?.after || box(undefined);
    const next = b.get(key)?.after || box(undefined);
    if (equal(previous, next)) return [];
    if (!previous.exists) {
      if (path[0] === "drafts" && defaults[path[1]] !== undefined) previous = box(defaults[path[1]]);
      if (["notes", "answers"].includes(path[0])) previous = box("");
      if (path[0] === "highlights") previous = box([]);
    }
    return [{ path, before: previous, after: next }];
  });
}
export function readPatchValue(state, path) {
  if (path[0] === "mockExam" && path[1] === "retryMarks")
    return box(state.mockExam?.retryMarks?.[path[2]]?.includes(path[3]) || undefined);
  if (path[0] === "mockExam" && path[1] === "retries") {
    const attempt = state.mockExam?.completed?.[path[2]];
    return box(attempt?.id === path[3] ? path.slice(4).reduce((value, key) => value?.[key], attempt.retries) : undefined);
  }
  if (path[0] === "mockExam" && path[1] === "completed") {
    const attempt = state.mockExam?.completed?.[path[2]];
    if (!attempt) return box(undefined);
    return box(submittedAttempt(attempt));
  }
  return box(path.reduce((value, key) => value?.[key], state));
}
export function applyLearningPatch(state, changes, at = Date.now()) {
  const result = structuredClone(state || { drafts: {}, answers: {}, notes: {}, highlights: {}, progress: {} });
  // Establish an explicitly selected submitted attempt before its retry fields,
  // independent of checkbox ordering. Never replace an attempt implicitly.
  const ordered = [...changes].sort((a,b) => Number(b?.path?.[1] === "completed") - Number(a?.path?.[1] === "completed"));
  for (const { path, after } of ordered) {
    if (!validPath(path) || !after || typeof after.exists !== "boolean" || (after.exists && after.value === undefined))
      throw new Error("가져올 학습 항목을 확인해 주세요.");
    if (path[0] === "mockExam") result.mockExam ||= { completed: {}, retryMarks: {}, retryMarkTimes: {} };
    if (path[0] === "mockExam" && path[1] === "completed") {
      const previous = result.mockExam.completed[path[2]];
      if (after.exists) {
        result.mockExam.completed[path[2]] = { ...structuredClone(after.value), updatedAt: at };
        if (previous?.id === after.value.id && previous.retries)
          result.mockExam.completed[path[2]].retries = previous.retries;
      } else delete result.mockExam.completed[path[2]];
      continue;
    }
    if (path[0] === "mockExam" && path[1] === "retries") {
      const attempt = result.mockExam.completed[path[2]];
      if (attempt?.id !== path[3]) throw new Error("재풀이의 원래 응시 기록을 먼저 선택해 주세요.");
      let target = attempt.retries ||= {};
      for (const key of path.slice(4,-1)) target = target[key] ||= {};
      if (after.exists) target[path.at(-1)] = structuredClone(after.value);
      else delete target[path.at(-1)];
      attempt.updatedAt = at;
      continue;
    }
    if (path[0] === "mockExam" && path[1] === "retryMarks") {
      const ids = new Set(result.mockExam.retryMarks[path[2]] || []);
      if (after.exists && after.value === true) ids.add(path[3]); else ids.delete(path[3]);
      result.mockExam.retryMarks[path[2]] = [...ids];
      result.mockExam.retryMarkTimes[path[2]] = at;
      continue;
    }
    let target = result;
    for (const key of path.slice(0,-1)) target = target[key] ||= {};
    if (after.exists) target[path.at(-1)] = structuredClone(after.value);
    else delete target[path.at(-1)];
  }
  return result;
}
export function patchLabel(path) {
  const labels = { drafts: "코드", answers: "답안", notes: "노트", highlights: "강조", progress: "학습 결과" };
  const fields = { attempts: "채점 횟수", passed: "정답 여부", score: "점수", at: "채점 시각", viewed: "해설 열람", retryMarked: "재풀이 표시",
    code: "코드", answers: "답안", files: "제출 파일", grade: "채점 결과", bestEarned: "최고 점수" };
  if (path[0] === "mockExam") return `${path[2]}회 · ${path[1] === "completed" ? "완료한 모의시험" : path[1] === "retries"
    ? `${path[4]} 재풀이 ${fields[path[5]]}${path[6] ? " (" + path[6] + ")" : ""}` : path[3] + " 재풀이 표시"}`;
  return `${path[1]} · ${labels[path[0]]}${path.length > 2 ? " (" + (fields[path[2]] || path[2]) + ")" : ""}`;
}
