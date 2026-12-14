import { mockRecords, retryEarned } from "./mock-records.js";
import { applyLearningPatch, equal, learningDiff, readPatchValue } from "../../shared/learning-patch.mjs";

export function normalizeState(value = {}) {
  value ||= {};
  const mockExam = mockRecords(value.mockExam);
  return {
    drafts: value.drafts || {},
    answers: value.answers || {},
    notes: value.notes || {},
    highlights: value.highlights || {},
    progress: value.progress || {},
    selected: value.selected || "home",
    ...(Object.keys(mockExam.completed).length || Object.keys(mockExam.retryMarks).length
      ? { mockExam }
      : {}),
  };
}

export function resumePracticeId(catalog, state) {
  const available = new Set(catalog.map(problem => problem.id));
  if (available.has(state.selected)) return state.selected;

  // Older records can have "home" as their only saved location. Grading is
  // timestamped; for undated edits use the last available practice entry.
  const recorded = new Set([state.progress, state.answers, state.highlights, state.notes, state.drafts]
    .flatMap(records => Object.keys(records || {})));
  let lastId = null;
  let latest = -1;
  for (const id of recorded) {
    if (!available.has(id)) continue;
    const time = Date.parse(state.progress?.[id]?.at) || 0;
    if (time >= latest) {
      lastId = id;
      latest = time;
    }
  }
  return lastId;
}
export function sameState(a, b) {
  return equal(normalizeState(a), normalizeState(b));
}

const learningLabels = {
  drafts: "코드",
  answers: "답안",
  notes: "노트",
  highlights: "강조",
  progress: "학습 결과",
};

// Summarize additions, edits and deletions once per problem and field for logout.
export function unsavedLearningItems(snapshot, baseline) {
  const current = normalizeState(snapshot);
  const saved = normalizeState(baseline);
  const items = [];
  for (const [field, label] of Object.entries(learningLabels)) {
    const ids = new Set([...Object.keys(current[field]), ...Object.keys(saved[field])]);
    for (const id of ids) {
      if (!equal(current[field][id], saved[field][id])) items.push(`${id} · ${label}`);
    }
  }
  if (!equal(current.mockExam, saved.mockExam)) items.push("모의시험 결과·재풀이 표시");
  return items;
}

// Both devices edited from baseline. Apply independent fields to the latest
// server revision, and leave overlapping edits or replaced attempts for review.
export function rebaseLearningState(baseline, local, remote) {
  if (!remote) return null;
  const before = normalizeState(baseline);
  const changes = [];
  const retries = new Map();
  for (const change of learningDiff(before, local)) {
    const { path, after } = change;
    const isRetry = path[0] === "mockExam";
    if (isRetry && (path[1] !== "retries" || remote.mockExam?.completed?.[path[2]]?.id !== path[3]))
      return null;
    const latest = readPatchValue(remote, path);
    if (equal(latest, after)) continue;
    if (!(isRetry && path[5] === "bestEarned") && !equal(latest, readPatchValue(before, path)))
      return null;
    changes.push(change);
    if (isRetry) retries.set(path[4], path[2]);
  }
  const merged = applyLearningPatch(normalizeState(remote), changes);
  for (const [id, round] of retries) {
    const attempt = merged.mockExam.completed[round];
    const retry = attempt.retries[id];
    const mine = local.mockExam.completed[round].retries?.[id];
    const theirs = remote.mockExam.completed[round].retries?.[id];
    const original = before.mockExam?.completed?.[round];
    const best = Math.max(retryEarned(mine), retryEarned(theirs),
      original?.id === attempt.id ? retryEarned(original.retries?.[id]) : 0);
    if (best > 0) retry.bestEarned = best;
    // A grade belongs to the exact inputs that were graded.
    const inputsMatch = source => source && equal(source.grade, retry.grade) &&
      ["code", "answers", "files"].every(key => equal(source[key], retry[key]));
    if (retry.grade && ![mine, theirs].some(inputsMatch)) delete retry.grade;
    retry.updatedAt = attempt.updatedAt;
  }
  if (local.selected !== before.selected) merged.selected = local.selected;
  return merged;
}
