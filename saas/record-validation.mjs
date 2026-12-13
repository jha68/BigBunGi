import { MAX_CONVERSATION_TURNS } from "../shared/ai-limits.mjs";

const PRACTICE_PROBLEM_ID = /^(?:t1-(?:0[1-9]|[12]\d|30)|t[23]-(?:0[1-9]|10))$/;
const MOCK_PROBLEM_ID = /^r(?:0[2-5]-(?:0[1-9]|1[0-4])|(?:0[6-9]|1[0-2])-0[1-6])$/;
const MOCK_ROUND = /^(?:[2-9]|1[0-2])$/;

export const validConversationId = id => typeof id === "string" &&
  (id === "home" || PRACTICE_PROBLEM_ID.test(id) || MOCK_PROBLEM_ID.test(id));

export function validConversation(turns) {
  if (!Array.isArray(turns) || turns.length > MAX_CONVERSATION_TURNS) return false;
  const ids = new Set();
  return turns.every((turn) => {
    if (!turn || typeof turn !== "object" || Array.isArray(turn)) return false;
    if (
      Object.keys(turn).some(
        (key) =>
          ![
            "id",
            "question",
            "answer",
            "error",
            "status",
            "model",
            "contextLines",
            "withExecution",
            "at",
            "truncated",
            "keyNumber",
            "retryError",
          ].includes(key),
      )
    )
      return false;
    if (
      typeof turn.id !== "string" ||
      !/^[a-zA-Z0-9_-]{1,120}$/.test(turn.id) ||
      ids.has(turn.id)
    )
      return false;
    ids.add(turn.id);
    return (
      typeof turn.question === "string" &&
      turn.question.length <= 4000 &&
      typeof turn.answer === "string" &&
      turn.answer.length <= 60000 &&
      typeof turn.error === "string" &&
      (turn.keyNumber === undefined || [1, 2].includes(turn.keyNumber)) &&
      (turn.retryError === undefined || typeof turn.retryError === "string") &&
      ["pending", "complete", "error"].includes(turn.status) &&
      typeof turn.model === "string" &&
      (turn.model === "server" || /^models\/gemini-[a-zA-Z0-9._-]{1,180}$/.test(turn.model)) &&
      Number.isSafeInteger(turn.contextLines) &&
      turn.contextLines >= 0 &&
      typeof turn.withExecution === "boolean" &&
      typeof turn.at === "string" &&
      turn.at.length <= 40 &&
      (turn.truncated === undefined || typeof turn.truncated === "boolean")
    );
  });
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

function validMockRecords(value) {
  if (!isRecord(value) || Object.keys(value).some(
    (key) => !["completed", "retryMarks", "retryMarkTimes"].includes(key),
  )) return false;
  const timestamp = (time) => Number.isSafeInteger(time) && time >= 0;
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
    questionMap(round, attempt.answers, isRecord) &&
    questionMap(round, attempt.code, (code) => typeof code === "string") &&
    questionMap(round, attempt.files, isRecord) &&
    (attempt.flags === undefined || questionMap(round, attempt.flags, (flag) => typeof flag === "boolean")) &&
    (attempt.retries === undefined || questionMap(round, attempt.retries, isRecord))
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
    !PRACTICE_PROBLEM_ID.test(state.selected)
  )
    return false;
  for (const field of fields.slice(0, 4)) {
    const values = state[field];
    if (!values || typeof values !== "object" || Array.isArray(values))
      return false;
    if (!validProblemKeys(values, field === "notes")) return false;
    if (
      (field === "drafts" || field === "notes") &&
      Object.values(values).some((value) => typeof value !== "string")
    )
      return false;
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
