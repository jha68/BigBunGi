import assert from "node:assert/strict";
import { test } from "node:test";
import { validStudyFilters } from "../../shared/study-filters.mjs";
import { planStudySelection, prepareStudyReply, STUDY_SHORTCUTS } from "../src/scoped-study.js";
import { planStudyQuestion } from "../src/study-plan.js";

function expectPlan(question, action, filters, options = {}) {
  const plan = planStudyQuestion(question);
  assert.deepEqual(plan, { action, filters, followUp: false, whole: false, ...options }, question);
  assert.ok(validStudyFilters(plan.filters));
}

test("home shortcuts and explicit presence checks use local lookups without reading dialogue", async () => {
  for (const { label, selection } of STUDY_SHORTCUTS)
    expectPlan(label, selection.action, selection.filters);
  expectPlan("다시 풀기 표시가 없고 노트가 있는 문제만 보여줘", "list", { retry: false, hasNotes: true });
  expectPlan("모의시험 중 형광펜 표시가 없는 문제만 보여줘", "list", { scopes: ["mock"], hasHighlights: false });
  expectPlan("AI 질문 이력이 없고 아직 풀지 않은 문제", "list", { asked: false, status: "unstarted" });
  expectPlan("통과한 문제 중 형광펜이 있는 문제 몇 개야?", "list", { hasHighlights: true, status: "passed" });
  expectPlan("List failed type 2 problems without notes", "list", {
    scopes: ["type2"], status: "unpassed", hasNotes: false,
  });
  const question = "문제별 AI 질문 기록이 있는 문제만 찾아줘";
  const { selection } = planStudySelection(planStudyQuestion(question), {}, []);
  const calls = [];
  const reply = await prepareStudyReply({
    catalog: [{ id: "t1-01", type: 1, title: "결측치" }], notes: {}, highlights: {}, progress: {},
  }, selection, question, {
    api: async path => {
      calls.push(path);
      return { records: [{ id: "t1-01", turnIds: ["turn-1"] }] };
    },
    signal: new AbortController().signal, snapshots: () => ({}),
  });
  assert.equal(calls.length, 1);
  assert.match(calls[0], /^\/conversations\?view=index&/);
  assert.match(reply.answer, /문제 1개/);
  assert.equal(reply.context, undefined);
});

test("synthesis, topic searches and highlights preserve the requested sources", () => {
  expectPlan("1유형 형광펜의 공통점을 정리해 줘", "answer", { scopes: ["type1"], sources: ["highlights"] });
  expectPlan("다시 풀기로 표시한 문제의 노트를 요약해 줘", "answer", { retry: true, sources: ["notes"] });
  expectPlan("전체 노트를 종합해서 요약해 줘", "answer", { sources: ["notes"] }, { whole: true });
  expectPlan("highlighted 된 노트 내용만 추려줘.", "collect", { sources: ["highlights"] });
  expectPlan("노트에서 형광펜 친 구절만 모아 줘", "collect", { sources: ["highlights"] });
  expectPlan("1유형 02번에서 다시 풀기로 표시했고 AI에게 질문했던 문제의 형광펜 요약", "answer", {
    scopes: ["type1"], problemIds: ["t1-02"], sources: ["highlights"], retry: true, asked: true,
  });
  expectPlan("AI 대화에서 결측치와 관련된 내용만 보여줘", "answer", { sources: ["qa"] });
  expectPlan("Summarize all notes and highlights", "answer", { sources: ["notes", "highlights"] }, { whole: true });
});

test("explicit exercise, mock and full-bank scopes remain narrow unless the user confirms", () => {
  expectPlan("제 3회 모의시험 12번의 AI 답변 보여줘", "collect", {
    scopes: ["mock"], problemIds: ["r03-12"], sources: ["qa"],
  });
  expectPlan("모의고사 12회 노트 요약", "answer", {
    scopes: ["mock"], problemIds: Array.from({ length: 6 }, (_, i) => "r12-0" + (i + 1)), sources: ["notes"],
  });
  expectPlan("T2-03과 t2-03, r07-02의 노트 원문", "collect", {
    problemIds: ["t2-03", "r07-02"], sources: ["notes"],
  });
  expectPlan("모든 문제 목록", "list", { scopes: ["type1", "type2", "type3", "mock"] }, { whole: true });
  const proposed = planStudyQuestion("연습 문제의 형광펜 모아보기");
  const selected = { scopes: ["mock"], sources: ["qa"] };
  const { conflict } = planStudySelection(proposed, selected, []);
  assert.deepEqual(conflict.keep.filters, selected);
  assert.deepEqual(conflict.replace.filters, { scopes: ["type1", "type2", "type3"], sources: ["highlights"] });
});

test("a follow-up can inherit the last scope while a fresh summary is independent", () => {
  const history = [{ studyScope: { ids: ["t2-01"], selection: { filters: { sources: ["qa"] } } } }];
  const followUp = planStudySelection(planStudyQuestion("그중 다시 풀기만 요약해 줘"), {}, history);
  assert.deepEqual(followUp.selection.previousIds, ["t2-01"]);
  assert.deepEqual(followUp.selection.filters, { sources: ["qa"], retry: true });
  assert.equal(planStudySelection(planStudyQuestion("노트 요약해 줘"), {}, history).selection.previousIds, undefined);
  assert.deepEqual(planStudyQuestion("안녕하세요!"), { action: "clarify" });
});
