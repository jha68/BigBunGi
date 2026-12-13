import test from "node:test";
import assert from "node:assert/strict";
import { matchesSubmission, mergeRunAnswers } from "../src/practice-results.js";

const id = "t3-01";
const problem = { id, starter: "# starter", fields: [{ key: "a" }, { key: "b" }] };
const context = { problem, answers: { a: "1", b: "2" } };
const result = { token: 2, code: "answer()", answers: { a: 3, b: 4, scratch: 1 } };

test("late Python answers update only untouched fields of their own problem", () => {
  const previous = { [id]: { a: "1", b: "" }, other: { b: "6" } };
  assert.deepEqual(mergeRunAnswers(previous, context, result.code, result), {
    [id]: { a: "3", b: "" }, other: previous.other,
  });
  assert.equal(mergeRunAnswers(previous, context, "new code", result), previous);
  assert.equal(mergeRunAnswers(previous, context, result.code, { ...result, error: "failed" }), previous);
  assert.equal(mergeRunAnswers(previous, context, result.code, { ...result, answers: {} }), previous);
  assert.deepEqual(mergeRunAnswers({}, { problem }, undefined, { ...result, code: problem.starter }),
    { [id]: { a: "3", b: "4" } });
});

test("grades follow the submitted answers and execution, including while loading the rubric", () => {
  const submission = { id, token: result.token, starter: problem.starter, answers: context.answers };
  const practice = {
    drafts: { [id]: result.code },
    answers: { [id]: context.answers },
    results: { [id]: result },
  };
  const matches = changes => matchesSubmission(submission, { ...practice, ...changes });
  assert.equal(matches({}), true);
  assert.equal(matches({ running: { id: "other" } }), true);
  assert.equal(matches({ running: { id } }), false);
  assert.equal(matches({ drafts: { [id]: "new code" } }), false);
  assert.equal(matches({ answers: { [id]: { a: "3", b: "4" } } }), false);
  assert.equal(matches({ results: { [id]: { ...result, token: 3 } } }), false);
  assert.equal(matches({ results: { [id]: { ...result, error: "failed" } } }), false);
  assert.equal(matches({ results: {} }), false);
});
