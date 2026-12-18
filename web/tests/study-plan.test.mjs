import assert from "node:assert/strict";
import { test } from "node:test";
import { validStudyFilters, validStudyScope } from "../../shared/study-filters.mjs";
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
  expectPlan("highlighted 된 노트 내용만 추려줘.", "collect", { sources: ["highlights"] }, { strictSource: "highlights" });
  expectPlan("노트에서 형광펜 친 구절만 모아 줘", "collect", { sources: ["highlights"] });
  expectPlan("1유형 02번에서 다시 풀기로 표시했고 AI에게 질문했던 문제의 형광펜 요약", "answer", {
    scopes: ["type1"], problemIds: ["t1-02"], sources: ["highlights"], retry: true, asked: true,
  });
  expectPlan("AI 대화에서 결측치와 관련된 내용만 보여줘", "answer", { sources: ["qa"] });
  expectPlan("Summarize all notes and highlights", "answer", { sources: ["notes", "highlights"] }, { whole: true });
});

test("explicit exclusions allow only the named source, regardless of word order", () => {
  for (const [question, source] of [
    ["이전 대화는 제외하고 노트만 요약해 줘", "notes"],
    ["풀이 노트만 요약하고 AI 대화 기록은 참고하지 말아 줘", "notes"],
    ["AI 질문과 답변을 빼고 노트 정리", "notes"],
    ["노트는 쓰지 말고 대화만 정리해 줘", "qa"],
    ["풀이 노트와 형광펜은 제외하고 AI 대화만 정리", "qa"],
    ["이전 대화 없이 형광펜만 요약해 줘", "highlights"],
    ["Summarize notes only. Do not include chats.", "notes"],
    ["Summarize chats without notes", "qa"],
    ["Only highlights, excluding AI conversations", "highlights"],
  ])
    expectPlan(question, "answer", { sources: [source] }, { strictSource: source });
  expectPlan("AI 질문한 문제의 대화는 제외하고 노트만 요약해 줘", "answer",
    { asked: true, sources: ["notes"] }, { strictSource: "notes" });
  expectPlan("노트를 빠짐없이 요약해 줘", "answer", { sources: ["notes"] }, { whole: true });
});

test("unresolved, contradictory or partial exclusions cannot fall back to notes or a previous selection", () => {
  for (const question of [
    "그중 이전 대화는 제외하고 요약", "노트와 질문을 제외하고 요약", "노트는 빼고 노트만 정리해줘",
    "어제 대화는 빼고 대화 전체 요약", "형광펜을 제외한 노트만 요약", "대화 중 질문만 정리해 줘",
    "형광펜과 대화 빼고 노트만", "노트는 제외하지 말고 대화만", "개인 정보는 빼고 노트만 요약",
    "Summarize everything except notes", "Summarize notes without personal details",
  ]) {
    const plan = planStudyQuestion(question);
    assert.equal(plan.action, "clarify", question);
    assert.throws(() => planStudySelection(plan, { sources: ["qa"] }, []), /참고할 자료/);
  }
});

test("a follow-up narrows a prior dialogue filter and never retrieves excluded Q&A, including on retries", async () => {
  const question = "그중 이전 대화는 제외하고 노트만 요약해 줘";
  const plan = planStudyQuestion(question);
  const history = [{ studyScope: { ids: ["t1-01"], selection: { filters: { sources: ["qa"] } } } }];
  const { selection } = planStudySelection(plan, { sources: ["notes", "qa"] }, history);
  assert.throws(() => planStudySelection(plan, { sources: ["qa"] }, history), /참고할 자료/);
  assert.deepEqual(selection.previousIds, ["t1-01"]);
  assert.deepEqual(selection.filters.sources, ["notes"]);
  const data = {
    catalog: [{ id: "t1-01", type: 1, title: "문제" }, { id: "t1-02", type: 1, title: "다른 문제" }],
    notes: { "t1-01": "선택한 노트", "t1-02": "다른 노트" }, highlights: {}, progress: {},
  };
  const calls = [];
  const services = {
    api: async path => { calls.push(path); return { records: [], unavailable: [] }; },
    snapshots: () => { calls.push("snapshots"); return {}; },
    signal: new AbortController().signal,
  };
  const reply = await prepareStudyReply(data, selection, question, services);
  assert.deepEqual(reply.context.documents, [{ id: "t1-01", title: "문제", source: "notes", text: "선택한 노트" }]);
  assert.ok(validStudyScope(reply.scope));
  const stale = { ...selection, filters: { sources: ["notes", "qa"] } };
  await assert.rejects(prepareStudyReply(data, stale, question, services), /참고할 자료/);
  await assert.rejects(prepareStudyReply(data, stale, "이전 대화를 제외하고 정리", services), /참고할 자료/);
  const oldTurn = { question, studyScope: { ids: ["t1-01"], selection: stale } };
  const followUp = planStudyQuestion("그중 공통점을 알려줘");
  assert.deepEqual(planStudySelection(followUp, {}, [oldTurn]).selection.filters.sources, ["notes"]);
  assert.throws(() => planStudySelection(followUp, { sources: ["qa"] }, [oldTurn]), /참고할 자료/);
  const list = planStudyQuestion("이전 대화 제외하고 노트만 문제 목록");
  assert.equal(list.action, "list");
  assert.deepEqual(list.filters.sources, ["notes"]);
  assert.deepEqual(calls, []);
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
