export const STUDY_SCOPES = {
  type1: "1유형", type2: "2유형", type3: "3유형", mock: "모의시험",
};
export const STUDY_SOURCES = {
  notes: "풀이 노트", highlights: "형광펜 구절", qa: "AI 질문·답변",
};
export const STUDY_STATUS = {
  passed: "통과", unpassed: "시도했지만 미통과", unstarted: "아직 시도하지 않음",
};
export const STUDY_ACTIONS = ["list", "collect", "answer"];
export const STUDY_FLAGS = ["retry", "asked", "hasNotes", "hasHighlights"];
export const STUDY_INPUT_TARGET = 3350;
export const studyProblemId = (id) => typeof id === "string" && /^(?:t[123]|r(?:0[2-9]|1[0-2]))-\d{2}$/.test(id);
export const problemScope = (id) => id.startsWith("r") ? "mock" : "type" + id[1];

const isRecord = (value) => value && typeof value === "object" && !Array.isArray(value);
const validList = (value, limit, isValid) => Array.isArray(value) && value.length > 0 &&
  value.length <= limit && new Set(value).size === value.length && value.every(isValid);

export function validStudyFilters(value) {
  if (!isRecord(value)) return false;
  return Object.entries(value).every(([key, items]) => {
    if (key === "scopes") return validList(items, 4, (item) => typeof item === "string" && Object.hasOwn(STUDY_SCOPES, item));
    if (key === "sources") return validList(items, 3, (item) => typeof item === "string" && Object.hasOwn(STUDY_SOURCES, item));
    if (key === "problemIds") return validList(items, 200, studyProblemId);
    if (key === "status") return typeof items === "string" && Object.hasOwn(STUDY_STATUS, items);
    return STUDY_FLAGS.includes(key) && typeof items === "boolean";
  });
}

export function studyTokenEstimate(text) {
  const ascii = text.replace(/[^\x00-\x7F]/g, "").length;
  return Math.ceil(ascii / 3 + (text.length - ascii) * 1.25);
}

export function studyFilterLabels(filters, titles = {}) {
  const labels = [
    ...(filters.scopes || []).map((id) => STUDY_SCOPES[id]),
    ...(filters.problemIds || []).map((id) => titles[id] || (id.startsWith("r")
      ? `모의시험 ${Number(id.slice(1, 3))}회 ${Number(id.slice(4))}번`
      : `${id[1]}유형 ${Number(id.slice(3))}번`)),
    ...(filters.status ? [STUDY_STATUS[filters.status]] : []),
  ];
  for (const [field, yes, no] of [
    ["retry", "다시 풀기 표시", "다시 풀기 표시 없음"],
    ["asked", "AI 질문 이력 있음", "AI 질문 이력 없음"],
    ["hasNotes", "노트 있음", "노트 없음"],
    ["hasHighlights", "형광펜 있음", "형광펜 없음"],
  ]) if (field in filters) labels.push(filters[field] ? yes : no);
  return [...labels, ...(filters.sources || []).map((id) => STUDY_SOURCES[id])];
}

export function resolveStudyFilters(selected, requested) {
  const replace = { ...selected, ...requested };
  const keep = { ...replace };
  const changes = new Set();
  for (const [key, current] of Object.entries(selected)) {
    if (!Object.hasOwn(requested, key)) continue;
    const next = requested[key];
    const staysWithin = Array.isArray(current)
      ? next.every((item) => current.includes(item))
      : next === current;
    if (staysWithin) continue;
    keep[key] = current;
    changes.add(key);
  }
  if (requested.problemIds && selected.scopes && keep.scopes &&
      !requested.problemIds.every((id) => keep.scopes.includes(problemScope(id)))) {
    changes.add("scopes");
    changes.add("problemIds");
    replace.scopes = requested.scopes || [...new Set(requested.problemIds.map(problemScope))];
    keep.scopes = selected.scopes;
    keep.problemIds = selected.problemIds;
    if (!keep.problemIds) delete keep.problemIds;
  }
  if (requested.scopes && selected.problemIds && !requested.problemIds &&
      !selected.problemIds.some((id) => requested.scopes.includes(problemScope(id)))) {
    changes.add("scopes");
    changes.add("problemIds");
    delete replace.problemIds;
    keep.scopes = selected.scopes;
    keep.problemIds = selected.problemIds;
    if (!keep.scopes) delete keep.scopes;
  }
  return { keep, requested: replace, changes: [...changes] };
}

export function validStudySelection(value) {
  return isRecord(value) && Object.keys(value).every((key) => ["action", "filters", "previousIds", "whole"].includes(key)) &&
    STUDY_ACTIONS.includes(value.action) && validStudyFilters(value.filters) &&
    (value.previousIds === undefined || (Array.isArray(value.previousIds) && value.previousIds.length <= 200 && value.previousIds.every(studyProblemId))) &&
    (value.whole === undefined || typeof value.whole === "boolean");
}

export function validStudyScope(value) {
  return isRecord(value) && Object.keys(value).every((key) => ["selection", "ids"].includes(key)) &&
    validStudySelection(value.selection) && Array.isArray(value.ids) &&
    value.ids.length <= 200 && value.ids.every(studyProblemId);
}
