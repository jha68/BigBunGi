import { MAX_ANSWER_CHARS, head } from "../../shared/ai-limits.mjs";
import { activeHighlights } from "./note-highlights.js";
import { gradeExam } from "./mock-exam.js";
import { planStudyQuestion, SOURCE_CLARIFICATION } from "./study-plan.js";
import {
  studyFilterLabels,
  resolveStudyFilters,
  STUDY_INPUT_TARGET,
  STUDY_SOURCES,
  studyTokenEstimate,
} from "../../shared/study-filters.mjs";

export const STUDY_SHORTCUTS = [
  { label: "AI 질문한 문제 보기", selection: { action: "list", filters: { asked: true } } },
  { label: "다시 풀기 목록", selection: { action: "list", filters: { retry: true } } },
  { label: "형광펜 모아보기", selection: { action: "collect", filters: { sources: ["highlights"] } } },
];

function requestedIds(selection) {
  const ids = selection.filters.problemIds;
  if (!selection.previousIds) return ids;
  return ids ? ids.filter((id) => selection.previousIds.includes(id)) : selection.previousIds;
}

async function studyCatalog(data, selection) {
  const { scopes, status } = selection.filters,
    ids = requestedIds(selection);
  const practice = data.catalog
    .filter(
      (problem) =>
        (!scopes || scopes.includes("type" + problem.type)) && (!ids || ids.includes(problem.id)),
    )
    .map((problem) => ({ ...problem, progress: data.progress[problem.id] || {} }));
  if (
    !data.loadMock ||
    (scopes && !scopes.includes("mock")) ||
    (ids && !ids.some((id) => id.startsWith("r")))
  )
    return { problems: practice, missing: false };

  try {
    const index = await data.loadMock("content/mock-exams/index.json");
    const rounds = index.filter(
      ({ round }) => !ids || ids.some((id) => id.startsWith(`r${String(round).padStart(2, "0")}-`)),
    );
    const results = await Promise.allSettled(
      rounds.map(async ({ round }) => {
        const exam = await data.loadMock(`content/mock-exams/rounds/${round}.json`);
        const attempt = data.mockExam?.completed?.[round];
        const grade =
          status && attempt
            ? gradeExam(
                exam.questions,
                await data.loadMock(`content/mock-exams/keys/${round}.json`),
                attempt,
              )
            : null;
        return exam.questions.map((problem, index) => ({
          ...problem,
          title: `${round}회 ${index + 1}번 · ${problem.title}`,
          progress: {
            retryMarked: !!data.mockExam?.retryMarks?.[round]?.includes(problem.id),
            attempts: attempt ? 1 : 0,
            passed: !!grade && grade.questions[index].adjustedEarned >= problem.points,
          },
        }));
      }),
    );
    return {
      problems: [
        ...practice,
        ...results.flatMap((result) => (result.status === "fulfilled" ? result.value : [])),
      ].filter((problem) => !ids || ids.includes(problem.id)),
      missing: results.some((result) => result.status === "rejected"),
    };
  } catch {
    return { problems: practice, missing: true };
  }
}

function mergedTurns(remote, local, known) {
  if (local?.clearing) return { ids: [], turns: [] };
  if (!known) return local ? { ids: local.turns.map(({ id }) => id), turns: local.turns } : null;
  const ids = new Set(remote?.turnIds || []);
  const turns = new Map((remote?.questions || []).map((turn) => [turn.id, turn]));
  for (const turn of local?.dirtyTurns || []) {
    ids.add(turn.id);
    turns.set(turn.id, turn);
  }
  return { ids: [...ids], turns: [...turns.values()] };
}

function matchesProgress(progress, status) {
  if (status === "passed") return !!progress.passed;
  if (status === "unpassed") return !!progress.attempts && !progress.passed;
  return status !== "unstarted" || !progress.attempts;
}

// Follow-up questions inherit the last confirmed selection, never an unrelated turn.
// A broader request requires an explicit choice before we read any evidence.
export function planStudySelection(proposed, studyFilters, history) {
  if (proposed.action === "clarify") throw new Error(proposed.message || SOURCE_CLARIFICATION);
  const { followUp, filters, strictSource, ...options } = proposed;
  const previousTurn = followUp ? history.findLast((entry) => entry.studyScope) : undefined;
  const previous = previousTurn?.studyScope;
  const base = {
    ...options,
    ...(previous && !filters.problemIds ? { previousIds: previous.ids } : {}),
  };
  const requested = { ...filters };
  let restriction = strictSource;
  if (previous?.selection.filters.sources && !requested.sources) {
    const prior = previousTurn.question && planStudyQuestion(previousTurn.question);
    if (prior?.action === "clarify") throw new Error(SOURCE_CLARIFICATION);
    restriction = prior?.strictSource;
    if (restriction) {
      if (!previous.selection.filters.sources.includes(restriction)) throw new Error(SOURCE_CLARIFICATION);
      requested.sources = [restriction];
    } else if (!studyFilters.sources) requested.sources = previous.selection.filters.sources;
  }
  const resolution = resolveStudyFilters(studyFilters, requested);
  // Never offer to keep a filter that contradicts a source restriction.
  if (restriction && resolution.changes.includes("sources")) throw new Error(SOURCE_CLARIFICATION);
  if (resolution.changes.length)
    return {
      conflict: {
        keep: { ...base, filters: resolution.keep },
        replace: { ...base, filters: resolution.requested },
        fields: resolution.changes,
      },
    };
  return { selection: { ...base, filters: resolution.keep } };
}

// Only an answer with evidence needs model inference. Lists, collections and empty
// selections finish locally and never acquire a generation request ID.
export async function prepareStudyReply(data, selection, question, services) {
  if (selection.action !== "list" && !selection.filters.sources)
    selection = { ...selection, filters: { ...selection.filters, sources: ["notes"] } };
  const evidence = await loadStudyEvidence(data, { ...selection, question }, services);
  services.signal.throwIfAborted();
  const scope = { selection, ids: evidence.problems.map(({ id }) => id) };
  const coverage = [
    `참고한 문제 ${scope.ids.length}개`,
    ...studyFilterLabels(selection.filters),
    ...evidence.limitations,
  ].join(" · ");
  if (selection.action !== "answer" || !evidence.documents.length)
    return { scope, coverage, answer: renderStudyRecords(selection.action, evidence) };
  const context = { documents: evidence.documents, whole: !!selection.whole };
  return { scope, coverage, context };
}

export async function loadStudyEvidence(data, selection, { api, snapshots, signal }) {
  const limitations = [];
  const { filters, action, whole } = selection;
  const sources = filters.sources || ["notes"];
  if (selection.question) {
    // A retry or previously confirmed selection can predate the current rules.
    // Check before reading local records or requesting any saved dialogue.
    const plan = planStudyQuestion(selection.question);
    if (plan.action === "clarify" || (action === "answer" && plan.action !== "answer") ||
        (plan.strictSource && sources.some(source => source !== plan.strictSource)))
      throw new Error(SOURCE_CLARIFICATION);
  }
  const usesLearningState =
    filters.retry !== undefined ||
    filters.status ||
    filters.hasNotes !== undefined ||
    filters.hasHighlights !== undefined ||
    (action !== "list" && sources.some((source) => source !== "qa"));
  if (api && data.syncStatus === "saved" && usesLearningState) {
    try {
      const { state } = await api("/state", "GET", undefined, { signal });
      if (state)
        data = {
          ...data,
          notes: state.notes || {},
          highlights: state.highlights || {},
          progress: state.progress || {},
          mockExam: state.mockExam,
        };
    } catch {
      signal.throwIfAborted();
      limitations.push("현재 브라우저에 있는 학습 기록을 참고했습니다.");
    }
  }
  const { problems, missing } = await studyCatalog(data, selection);
  if (missing) limitations.push("일부 모의시험 문제를 불러오지 못했습니다.");
  let candidates = problems.filter(({ progress, id }) => {
    const note = data.notes[id] || "";
    return (
      matchesProgress(progress, filters.status) &&
      (filters.retry === undefined || !!progress.retryMarked === filters.retry) &&
      (filters.hasNotes === undefined || !!note.trim() === filters.hasNotes) &&
      (filters.hasHighlights === undefined ||
        !!activeHighlights(note, data.highlights[id]).length === filters.hasHighlights)
    );
  });
  async function readHistory(view, selected) {
    if (!api || !selected.length) return null;
    try {
      const query = new URLSearchParams({
        view,
        scope: "all",
        ids: selected.map(({ id }) => id).join(","),
      });
      const data = await api("/conversations?" + query, "GET", undefined, { signal });
      return {
        records: new Map(data.records.map((record) => [record.id, record])),
        unavailable: new Set(data.unavailable),
      };
    } catch {
      signal.throwIfAborted();
      return null;
    }
  }
  if (filters.asked !== undefined) {
    const index = await readHistory("index", candidates);
    const local = snapshots();
    let unavailable = 0;
    candidates = candidates.filter(({ id }) => {
      const turns = mergedTurns(index?.records.get(id), local[id], !!index && !index.unavailable.has(id));
      if (!turns) {
        if (api) unavailable++;
        return !api && !filters.asked;
      }
      return !!turns.ids.length === filters.asked;
    });
    if (unavailable) limitations.push(`질문 이력을 확인하지 못한 문제 ${unavailable}개가 있습니다.`);
  }
  signal.throwIfAborted();
  if (action === "list") return { problems: candidates, documents: [], limitations };

  const qa = sources.includes("qa") ? await readHistory("qa", candidates) : null;
  const local = sources.includes("qa") ? snapshots() : null,
    documents = [];
  let unavailableQA = 0;
  for (const { id, title } of candidates) {
    const note = data.notes[id] || "";
    for (const source of sources) {
      let text;
      if (source === "notes") text = note;
      else if (source === "highlights")
        text = activeHighlights(note, data.highlights[id])
          .map((item) => item.text)
          .join("\n\n");
      else if (source === "qa") {
        const q = mergedTurns(qa?.records.get(id), local[id], !!qa && !qa.unavailable.has(id));
        if (api && !q) unavailableQA++;
        text = q?.turns
          .filter((turn) => turn.status === "complete" && turn.answer && !turn.error)
          .slice(-5)
          .map((turn) => `Q. ${head(turn.question, 1000)}\n\n${head(turn.answer, 1500)}`)
          .join("\n\n");
      }
      if (text?.trim()) documents.push({ id, title, source, text });
    }
  }
  if (unavailableQA) limitations.push(`AI 대화를 확인하지 못한 문제 ${unavailableQA}개가 있습니다.`);
  const clipped =
    action === "answer" && !whole ? limitStudyEvidence(documents, selection.question || "") : documents;
  if (documents.length && !clipped.length)
    throw new Error("질문이 길어 참고 자료를 담기 어렵습니다. 질문을 줄여 주세요.");
  if (clipped.length !== documents.length || clipped.some((part, index) => part !== documents[index]))
    limitations.push("일부 긴 자료는 길이 제한으로 줄였습니다.");
  const seen = new Set(clipped.map(({ id }) => id));
  return { problems: candidates.filter(({ id }) => seen.has(id)), documents: clipped, limitations };
}

function limitStudyEvidence(documents, question) {
  let remaining = Math.max(0, STUDY_INPUT_TARGET - studyTokenEstimate(JSON.stringify(question)) - 20);
  const included = [];
  const size = (item) =>
    studyTokenEstimate(JSON.stringify({ ...item, source: STUDY_SOURCES[item.source] }));
  for (const [index, item] of documents.entries()) {
    if (remaining < 2) break;
    const fullSize = size(item);
    const share = Math.min(remaining, Math.max(100, Math.floor(remaining / (documents.length - index))));
    if (fullSize <= share) {
      included.push(item);
      remaining -= fullSize + 1;
    } else {
      const base = size({ ...item, text: "" });
      let cut = Math.floor(
        (item.text.length * Math.max(0, share - base - 5)) / Math.max(1, fullSize - base),
      );
      while (cut > 0 && size({ ...item, text: item.text.slice(0, cut) }) > share)
        cut = Math.floor(cut * 0.9);
      if (cut <= 0) continue;
      const newline = item.text.lastIndexOf("\n", cut);
      const part = { ...item, text: head(item.text, newline > cut * 0.75 ? newline : cut).trim() };
      if (!part.text) continue;
      included.push(part);
      remaining -= size(part) + 1;
    }
  }
  return included;
}

const problemLink = ({ id, title }) => `[${title.replace(/[\[\]\\]/g, "\\$&")}](#${id})`;
export function renderStudyRecords(action, { problems, documents, limitations }) {
  const lines =
    action === "list"
      ? problems.map((problem) => `- ${problemLink(problem)}`)
      : documents.map(
          ({ source, text, ...problem }) =>
            `### ${problemLink(problem)} · ${STUDY_SOURCES[source]}\n\n${text}`,
        );
  const answer = lines.length
    ? action === "list"
      ? `문제 ${lines.length}개\n\n${lines.join("\n")}`
      : lines.join("\n\n")
    : "선택한 범위에 해당하는 기록이 없습니다.";
  const suffix = limitations.length ? "\n\n" + limitations.join(" ") : "";
  if (answer.length + suffix.length <= MAX_ANSWER_CHARS) return answer + suffix;
  const notice = "\n\n나머지 기록을 보려면 문제 범위를 좁혀 주세요.";
  const ending = notice + head(suffix, MAX_ANSWER_CHARS - notice.length);
  return head(answer, MAX_ANSWER_CHARS - ending.length) + ending;
}
