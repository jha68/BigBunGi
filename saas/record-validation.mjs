import { validAIRequestId } from "../shared/ai-recovery.mjs";
import { validStudyScope } from "../shared/study-filters.mjs";
import { MAX_QUESTION_CHARS, MAX_ANSWER_CHARS, MAX_CONVERSATION_TURNS } from "../shared/ai-limits.mjs";

const PRACTICE_PROBLEM_ID = /^(?:t1-(?:0[1-9]|[12]\d|30)|t[23]-(?:0[1-9]|10))$/;
const MOCK_PROBLEM_ID = /^r(?:0[2-5]-(?:0[1-9]|1[0-4])|(?:0[6-9]|1[0-2])-0[1-6])$/;
const MOCK_ROUND = /^(?:[2-9]|1[0-2])$/;

export const validConversationId = id => typeof id === "string" &&
  (id === "home" || PRACTICE_PROBLEM_ID.test(id) || MOCK_PROBLEM_ID.test(id));

const turnFields = new Set([
  "id", "question", "answer", "error", "status", "model", "contextLines", "withExecution", "at",
  "truncated", "keyNumber", "retryError", "aiRequestId", "aiTerminal", "aiUnavailable", "studyScope",
]);

function validTurn(turn, conversationId) {
  if (!isRecord(turn) || Object.keys(turn).some(key => !turnFields.has(key))) return false;
  if (turn.studyScope !== undefined && (conversationId !== "home" || !validStudyScope(turn.studyScope)))
    return false;
  return (
    text(turn.id) && /^[a-zA-Z0-9_-]{1,120}$/.test(turn.id) &&
    text(turn.question) && turn.question.length <= MAX_QUESTION_CHARS &&
    text(turn.answer) && turn.answer.length <= MAX_ANSWER_CHARS &&
    text(turn.error) &&
    ["pending", "complete", "error"].includes(turn.status) &&
    text(turn.model) && (turn.model === "server" || /^models\/gemini-[a-zA-Z0-9._-]{1,180}$/.test(turn.model)) &&
    Number.isSafeInteger(turn.contextLines) && turn.contextLines >= 0 &&
    flag(turn.withExecution) && text(turn.at) && turn.at.length <= 40 &&
    (turn.keyNumber === undefined || [1, 2].includes(turn.keyNumber)) &&
    (turn.retryError === undefined || text(turn.retryError)) &&
    (turn.truncated === undefined || flag(turn.truncated)) &&
    (turn.aiRequestId === undefined || validAIRequestId(turn.aiRequestId)) &&
    (turn.aiTerminal === undefined || flag(turn.aiTerminal)) &&
    (turn.aiUnavailable === undefined || ["deleted", "expired"].includes(turn.aiUnavailable))
  );
}

export function validConversation(turns, conversationId) {
  if (!Array.isArray(turns) || turns.length > MAX_CONVERSATION_TURNS) return false;
  const ids = new Set();
  for (const turn of turns) {
    if (!validTurn(turn, conversationId) || ids.has(turn.id)) return false;
    ids.add(turn.id);
  }
  return true;
}

function validProblemKeys(values, allowMock) {
  const ids = Object.keys(values);
  return (
    ids.every((id) => PRACTICE_PROBLEM_ID.test(id) || (allowMock && MOCK_PROBLEM_ID.test(id)))
  );
}

function isRecord(value) {
  return value && typeof value === "object" && !Array.isArray(value);
}

const timestamp = value => Number.isSafeInteger(value) && value >= 0;
const text = value => typeof value === "string";
const flag = value => typeof value === "boolean";
const score = value => Number.isFinite(value) && value >= 0 && value <= 100;
const scalar = value => value === null || text(value) || flag(value) || Number.isFinite(value);

// Older clients omit fields they have not used yet. Validate fields present
// without manufacturing defaults, changing a grade or discarding a draft.
function fieldsMatch(value, schema) {
  return isRecord(value) && Object.entries(value).every(([key, item]) =>
    Object.hasOwn(schema, key) && schema[key](item));
}

function validAnswers(value) {
  if (!isRecord(value)) return false;
  const keys = Object.keys(value);
  return keys.length <= 64 && keys.every(key => /^[\w-]{1,128}$/.test(key) &&
    !["__proto__", "constructor", "prototype"].includes(key) && scalar(value[key]));
}

const validProgress = value => fieldsMatch(value, {
  attempts: timestamp, score, passed: flag, retryMarked: flag, viewed: flag,
  at: date => text(date) && date.length <= 40 && Number.isFinite(Date.parse(date)),
});

function validSubmission(file) {
  return isRecord(file) && Object.keys(file).every(key => ["columns", "rows"].includes(key)) &&
    Array.isArray(file.columns) && file.columns.length === 1 && file.columns[0] === "pred" &&
    Array.isArray(file.rows) && file.rows.length <= 10000 && file.rows.every(row =>
      isRecord(row) && Object.keys(row).length === 1 && (text(row.pred) || Number.isFinite(row.pred)));
}

const validGrade = grade => score(grade?.earned) &&
  (grade.metric === undefined || Number.isFinite(grade.threshold)) && fieldsMatch(grade, {
    earned: score, score, passed: flag, higher: flag, metric: Number.isFinite,
    threshold: Number.isFinite, metricName: text, message: text, rows: timestamp, error: text,
    details: items => Array.isArray(items) && items.length <= 64 && items.every(item => fieldsMatch(item, {
      key: text, label: text, correct: flag, actual: scalar, expected: scalar, formatError: text,
    })),
  });

const validRetry = retry => fieldsMatch(retry, {
  code: text, answers: validAnswers, bestEarned: score, updatedAt: timestamp, grade: validGrade,
  files: files => isRecord(files) && Object.values(files).every(validSubmission),
});

function validMockRecords(value) {
  if (!isRecord(value) || Object.keys(value).some(
    (key) => !["completed", "retryMarks", "retryMarkTimes"].includes(key),
  )) return false;
  const rounds = (map, valid) => isRecord(map) && Object.entries(map).every(
    ([round, entry]) => MOCK_ROUND.test(round) && valid(round, entry),
  );
  const inRound = (round, id) => typeof id === "string" &&
    MOCK_PROBLEM_ID.test(id) && Number(id.slice(1, 3)) === Number(round);
  const questionMap = (round, map, valid) => isRecord(map) && Object.entries(map).every(
    ([id, entry]) => inRound(round, id) && valid(entry),
  );
  return rounds(value.completed, (round, attempt) => (
    isRecord(attempt) && attempt.round === Number(round) &&
    Object.keys(attempt).every((key) => [
      "id", "round", "startedAt", "deadline", "submittedAt", "updatedAt",
      "index", "answers", "code", "files", "flags", "memo", "retries",
    ].includes(key)) &&
    typeof attempt.id === "string" && attempt.id.length > 0 && attempt.id.length <= 128 &&
    [attempt.startedAt, attempt.deadline, attempt.submittedAt].every(timestamp) &&
    (attempt.updatedAt === undefined || timestamp(attempt.updatedAt)) &&
    (attempt.memo === undefined || text(attempt.memo)) &&
    (attempt.index === undefined || (timestamp(attempt.index) && attempt.index < (Number(round) <= 5 ? 14 : 6))) &&
    questionMap(round, attempt.answers, validAnswers) &&
    questionMap(round, attempt.code, (code) => typeof code === "string") &&
    questionMap(round, attempt.files, validSubmission) &&
    (attempt.flags === undefined || questionMap(round, attempt.flags, (flag) => typeof flag === "boolean")) &&
    (attempt.retries === undefined || questionMap(round, attempt.retries, validRetry))
  )) && rounds(value.retryMarks, (round, ids) => (
    Array.isArray(ids) && ids.length <= 14 && ids.every((id) => inRound(round, id))
  )) && rounds(value.retryMarkTimes, (_round, time) => timestamp(time));
}

export function validState(state) {
  if (!state || typeof state !== "object" || Array.isArray(state)) return false;
  const fields = [
    "drafts",
    "answers",
    "notes",
    "progress",
    "selected",
    "highlights",
    "mockExam",
  ];
  if (Object.keys(state).some((key) => !fields.includes(key))) return false;
  if (state.mockExam !== undefined && !validMockRecords(state.mockExam)) return false;
  if (
    state.selected != null &&
    state.selected !== "home" &&
    (!text(state.selected) || !PRACTICE_PROBLEM_ID.test(state.selected))
  )
    return false;
  for (const field of fields.slice(0, 4)) {
    const values = state[field];
    if (!values || typeof values !== "object" || Array.isArray(values))
      return false;
    if (!validProblemKeys(values, field === "notes")) return false;
    const valid = field === "answers" ? validAnswers : field === "progress" ? validProgress : text;
    if (!Object.values(values).every(valid)) return false;
  }
  if (state.highlights !== undefined) {
    if (
      !state.highlights ||
      typeof state.highlights !== "object" ||
      Array.isArray(state.highlights) ||
      !validProblemKeys(state.highlights, true)
    )
      return false;
    for (const items of Object.values(state.highlights)) {
      if (!Array.isArray(items) || items.length > 100) return false;
      if (
        items.some(
          (item) =>
            !item ||
            Object.keys(item).some(
              (key) =>
                ![
                  "id",
                  "text",
                  "quote",
                  "start",
                  "before",
                  "after",
                  "noteHash",
                ].includes(key),
            ) ||
            typeof item.id !== "string" ||
            !/^[a-zA-Z0-9_-]{1,120}$/.test(item.id) ||
            !["text", "quote", "before", "after", "noteHash"].every(
              (key) => typeof item[key] === "string",
            ) ||
            item.text.length > 6000 ||
            item.quote.length > 6000 ||
            !item.quote.trim() ||
            item.before.length > 64 ||
            item.after.length > 64 ||
            item.noteHash.length > 40 ||
            !Number.isSafeInteger(item.start) ||
            item.start < 0 ||
            item.start > 1000000,
        )
      )
        return false;
    }
  }
  return true;
}
