import { mockRecords, retryEarned } from "./mock-records.js";
import { applyLearningPatch, equal, learningDiff, readPatchValue } from "../../shared/learning-patch.mjs";

export const SYNC_URL = (import.meta.env?.VITE_SYNC_API_URL || "").replace(
  /\/$/,
  "",
);

export class SyncError extends Error {
  constructor(message, status) {
    super(message);
    this.status = status;
  }
}
export async function syncRequest(
  base,
  path,
  method = "GET",
  data,
  fetcher = fetch,
) {
  let response;
  try {
    response = await fetcher(base + path, {
      method,
      credentials: "include",
      cache: "no-store",
      headers: data === undefined ? {} : { "Content-Type": "application/json" },
      body: data === undefined ? undefined : JSON.stringify(data),
      signal: AbortSignal.timeout(20000),
    });
  } catch {
    throw new SyncError(
      "동기화 서버에 연결하지 못했습니다. 이 브라우저의 기록은 유지됩니다.",
      0,
    );
  }
  let body;
  try {
    body = await response.json();
  } catch {
    throw new SyncError(
      "서버 응답을 확인하지 못했습니다. 다시 시도해 주세요.",
      response.status,
    );
  }
  if (!response.ok)
    throw new SyncError(
      body.error || "기록을 동기화하지 못했습니다.",
      response.status,
    );
  return body;
}
export function normalizeState(value = {}) {
  value ||= {};
  const mockExam = mockRecords(value.mockExam);
  return {
    drafts: value.drafts || {},
    answers: value.answers || {},
    notes: value.notes || {},
    highlights: value.highlights || {},
    progress: value.progress || {},
    selected: value.selected || "t1-01",
    ...(Object.keys(mockExam.completed).length || Object.keys(mockExam.retryMarks).length
      ? { mockExam }
      : {}),
  };
}
export function sameState(a, b) {
  return equal(normalizeState(a), normalizeState(b));
}
export function hasRecords(value) {
  return ["drafts", "answers", "notes", "highlights", "progress"].some(
    (key) => Object.keys(value?.[key] || {}).length > 0,
  );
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
  merged.selected = local.selected;
  return merged;
}
export function downloadState(value) {
  const url = URL.createObjectURL(
    new Blob([JSON.stringify(normalizeState(value), null, 2)], {
      type: "application/json",
    }),
  );
  const link = document.createElement("a");
  link.href = url;
  link.download = "bigbungi-records-backup.json";
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
