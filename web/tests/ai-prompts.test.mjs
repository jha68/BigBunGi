import { test } from "node:test";
import assert from "node:assert/strict";
import { makeContext } from "../src/ai-context.js";
import { makeRequest, makeNoteRequest } from "../../saas/ai-prompts.mjs";

const problem = {
  id: "t1-01",
  type: 1,
  title: "조건별 평균",
  scenario: "데이터를 분석하세요",
  steps: ["평균 구하기"],
  fields: [{ key: "result", decimals: 3 }],
  files: [
    {
      name: "sample.csv",
      rows: 200,
      columns: [{ name: "age" }],
      preview: [{ age: 80 }],
    },
  ],
  solution: "DO_NOT_SEND",
  expected: "DO_NOT_SEND",
};
test("context snapshots the current problem/code/schema and real execution, without reference answers", () => {
  const result = {
    code: "old code",
    stdout: "hello",
    error: "ValueError: test",
    answers: {},
    duration: 1,
  };
  const context = makeContext(problem, "new code", result);
  assert.equal(context.currentCode, "new code");
  assert.equal(context.lastExecution.matchesCurrentCode, false);
  assert.equal(context.lastExecution.error, "ValueError: test");
  assert.equal(context.problem.datasets[0].totalRows, 200);
  assert.equal(context.problem.datasets[0].previewOnly, true);
  assert.ok(!JSON.stringify(context).includes("DO_NOT_SEND"));
  assert.ok(!makeContext(problem, "x", result, false).lastExecution);
  assert.throws(() => makeContext(problem, "x".repeat(60001)), /60,000/);
});

test("execution excerpts preserve the Python exception and bound dynamic data", () => {
  const { lastExecution } = makeContext(problem, "current", {
    code: "previous",
    stdout: "가".repeat(5999) + "😃",
    stderr: "warning\n".repeat(1000) + "last warning",
    error: "Traceback\n".repeat(900) + "ValueError: invalid median",
    answers: { result: 0, extra: ["DO_NOT_SEND".repeat(30000)] },
    submission: {
      columns: ["id", "x".repeat(10000), ...Array(100).fill("other")],
      rows: [{ secret: "DO_NOT_SEND" }],
    },
  });
  assert.equal(lastExecution.matchesCurrentCode, false);
  assert.equal(lastExecution.stdout, "가".repeat(5999));
  assert.equal(lastExecution.stderr.length, 3000);
  assert.match(lastExecution.stderr, /last warning$/);
  assert.equal(lastExecution.error.length, 6000);
  assert.match(lastExecution.error, /ValueError: invalid median$/);
  assert.deepEqual(lastExecution.answers, { result: 0 });
  assert.equal(lastExecution.submission.rows, 1);
  assert.equal(lastExecution.submission.columns.length, 20);
  assert.equal(lastExecution.submission.columns[1].length, 120);
  assert.equal(lastExecution.outputMayBeTruncated, true);
  assert.doesNotMatch(JSON.stringify(lastExecution), /DO_NOT_SEND/);
  for (const result of ["1".repeat(1000), [1, 2], { id: "row" }]) {
    const snapshot = makeContext(problem, "", { answers: { result } }).lastExecution;
    assert.deepEqual(snapshot.answers, {});
    assert.equal(snapshot.outputMayBeTruncated, true);
  }
  const normal = makeContext(problem, "", { answers: { result: "0.01" } }).lastExecution;
  assert.deepEqual(normal.answers, { result: "0.01" });
  assert.equal(normal.outputMayBeTruncated, false);
});

test("pending and failed partial answers never become prompt or note material", () => {
  const history = [
    { question: "legacy", answer: "yes" },
    { question: "ok", status: "complete", answer: "yes" },
    { question: "unfinished", status: "pending", answer: "partial" },
    { question: "errored", status: "error", answer: "partial", error: "" },
  ];
  const payload = makeRequest({ context: {}, question: "next", history });
  assert.equal(payload.contents.length, 5);
  for (const result of [payload, makeNoteRequest({ history })])
    assert.doesNotMatch(JSON.stringify(result), /unfinished|errored|partial/);
});

test("multi-turn request uses only completed turns and latest code", () => {
  const context = makeContext(problem, "print(18)");
  const history = [
    { question: "first", answer: "explanation" },
    { question: "failed", error: "quota" },
  ];
  const payload = makeRequest({
    context,
    question: "왜 그렇게 계산하나요?",
    history,
  });
  assert.deepEqual(
    payload.contents.map((c) => c.role),
    ["user", "model", "user"],
  );
  assert.match(payload.contents.at(-1).parts[0].text, /print\(18\)/);
  assert.ok(!JSON.stringify(payload).includes("failed"));
  assert.throws(() => makeRequest({ context, question: "  " }), /질문/);
  assert.throws(
    () => makeRequest({ context, question: "x".repeat(4001) }),
    /4,000/,
  );
});

test("submitted mock review includes that question's grade and reference", () => {
  const item = { ...problem, id: "r12-01" };
  const code = "print(15)";
  const review = {
    round: 12,
    questionNumber: 1,
    earnedPoints: 0,
    availablePoints: 10,
    answers: [{ label: "행 개수", actual: 15, expected: 18, correct: false }],
    referenceCode: "print(18)",
  };
  const context = makeContext(item, code, null, false, review);
  const payload = makeRequest({ context, question: "두 코드가 어떻게 달라?" });
  const input = JSON.parse(payload.contents.at(-1).parts[0].text.split("\n")[1]);
  assert.equal(input.problem.id, item.id);
  assert.equal(input.currentCode, code);
  assert.equal(input.examReview.referenceCode, review.referenceCode);
  assert.deepEqual(input.examReview.answers, review.answers);
  assert.equal(input.lastExecution, undefined);
  assert.match(payload.systemInstruction.parts[0].text, /모의시험 제출 후 복습 화면/);
  assert.doesNotMatch(payload.systemInstruction.parts[0].text, /오른쪽 코드 실행 버튼/);
  assert.doesNotMatch(JSON.stringify(payload), /DO_NOT_SEND/);
  assert.equal(makeContext(item, code, null).examReview, undefined);
});

test("note generation summarizes all successful conversations and excludes failed turns", () => {
  const history = Array.from({ length: 8 }, (_, i) => ({
    question: `question-${i}`,
    answer:
      i === 0
        ? "평균으로 채우세요.\n```python\ndf.fillna(df.mean())\n```"
        : `answer-${i}`,
  }));
  history.push(
    { question: "pending", answer: "" },
    { question: "failed", answer: "bad", error: "quota" },
  );
  const payload = makeNoteRequest({ history });
  const data = JSON.parse(payload.contents[0].parts[0].text);
  assert.equal(data.conversations.length, 8);
  assert.equal(data.conversations[0].question, "question-0");
  assert.ok(data.conversations[0].answer.includes("df.fillna(df.mean())"));
  assert.ok(
    payload.systemInstruction.parts[0].text.includes("핵심 Python 코드 1~3줄"),
  );
  assert.deepEqual(Object.keys(data), ["conversations"]);
  assert.equal(data.context, undefined);
  assert.ok(
    payload.systemInstruction.parts[0].text.includes("Q. 질문 요지 한 줄"),
  );
  assert.ok(
    !payload.systemInstruction.parts[0].text.includes("당신은 빅데이터"),
  );
  assert.ok(!JSON.stringify(payload).includes("DO_NOT_SEND"));
  assert.throws(() => makeNoteRequest({ history: [] }), /질문·답변/);
});

test("note generation forwards optional user instructions separately", () => {
  const history = [{ question: "오류 원인?", answer: "수정 방법" }];
  const instructions = `  Z-score 공식과 ddof 차이를 포함해 줘.  `;
  const payload = makeNoteRequest({ history, instructions });
  const data = JSON.parse(payload.contents[0].parts[0].text);
  assert.deepEqual(data.conversations, history);
  assert.equal(data.instructions, "Z-score 공식과 ddof 차이를 포함해 줘.");
  assert.ok(payload.systemInstruction.parts[0].text.includes("기본 요약 형식보다 우선 반영"));
  assert.deepEqual(Object.keys(JSON.parse(makeNoteRequest({ history, instructions: "  " }).contents[0].parts[0].text)), ["conversations"]);
  assert.throws(() => makeNoteRequest({ history, instructions: "가".repeat(2001) }), /2,000/);
});
