import assert from "node:assert/strict";
import { test } from "node:test";
import { resolveStudyFilters, STUDY_INPUT_TARGET, studyTokenEstimate } from "../../shared/study-filters.mjs";
import { noteHash } from "../src/note-highlights.js";
import { loadStudyEvidence, planStudySelection, prepareStudyReply, renderStudyRecords } from "../src/scoped-study.js";
import { MAX_ANSWER_CHARS } from "../../shared/ai-limits.mjs";

const note = "전송하면 안 되는 노트 원문\n중앙값으로 채웠다";
const data = {
  catalog: [
    { id: "t1-01", type: 1, title: "결측치" },
    { id: "t1-02", type: 1, title: "그룹 집계" },
    { id: "t2-01", type: 2, title: "모델링" },
  ],
  notes: { "t1-01": note, "t1-02": "필터 밖 노트", "t2-01": "다른 유형 노트" },
  highlights: { "t1-01": [{ text: "중앙값으로 채웠다", noteHash: noteHash(note) }, { text: "이미 사라진 형광펜", noteHash: "old" }] },
  progress: { "t1-01": { retryMarked: true }, "t1-02": { retryMarked: true } },
  syncStatus: "saving",
};
const noHistory = () => ({});
const signal = new AbortController().signal;

test("only a follow-up inherits the last confirmed problems and sources unless explicitly replaced", () => {
  const history = [
    { studyScope: { ids: ["t2-01"], selection: { filters: { sources: ["qa"] } } } },
    { studyScope: { ids: ["t1-01"], selection: { filters: { sources: ["notes"] } } } },
    { question: "unscoped" },
  ];
  const proposed = { action: "answer", followUp: true, filters: {} };
  assert.deepEqual(planStudySelection(proposed, {}, history).selection, {
    action: "answer", previousIds: ["t1-01"], filters: { sources: ["notes"] },
  });
  const filters = { problemIds: ["t2-01"], sources: ["highlights"] };
  assert.deepEqual(planStudySelection({ ...proposed, filters }, {}, history).selection, {
    action: "answer", filters,
  });
  assert.deepEqual(planStudySelection({ ...proposed, followUp: false }, {}, history).selection, {
    action: "answer", filters: {},
  });
  assert.deepEqual(proposed, { action: "answer", followUp: true, filters: {} });
});

test("a source conflict presents both options before loading study data", () => {
  const proposed = { action: "collect", filters: { sources: ["qa"] } };
  const selected = { sources: ["notes"] };
  assert.deepEqual(planStudySelection(proposed, selected, []), {
    conflict: { fields: ["sources"], keep: { action: "collect", filters: selected }, replace: proposed },
  });
});

test("long study output keeps its coverage warning and complete Unicode characters", () => {
  for (const prefix of ["", "a"]) {
    const answer = renderStudyRecords("collect", {
      documents: [{ ...data.catalog[0], source: "notes", text: prefix + "😀".repeat(40000) }],
      limitations: ["저장된 기록 일부가 누락되었습니다."],
    });
    assert.ok(answer.length <= MAX_ANSWER_CHARS);
    assert.doesNotMatch(answer, /[\uD800-\uDFFF]/u);
    assert.match(answer, /범위를 좁혀 주세요\.\n\n저장된 기록 일부가 누락되었습니다\.$/);
  }
});

test("narrowing preserves the selected scope and incompatible sources and problem scopes need confirmation", () => {
  const selected = { scopes: ["type1", "type2"], sources: ["notes"], retry: true };
  const narrowed = resolveStudyFilters(selected, { scopes: ["type1"], asked: true });
  assert.deepEqual(narrowed.keep, { scopes: ["type1"], sources: ["notes"], retry: true, asked: true });
  assert.deepEqual(narrowed.changes, []);
  const conflicted = resolveStudyFilters(selected, { scopes: ["mock"], sources: ["qa"], asked: true });
  assert.deepEqual(conflicted.keep, { ...selected, asked: true });
  assert.deepEqual(conflicted.requested, { scopes: ["mock"], sources: ["qa"], retry: true, asked: true });
  assert.deepEqual(conflicted.changes, ["scopes", "sources"]);

  const specific = resolveStudyFilters({ scopes: ["type1"] }, { scopes: ["type2"], problemIds: ["t2-01"] });
  assert.deepEqual(specific.changes, ["scopes", "problemIds"]);
  assert.deepEqual(specific.keep, { scopes: ["type1"] });
  assert.deepEqual(specific.requested, { scopes: ["type2"], problemIds: ["t2-01"] });
  assert.deepEqual(resolveStudyFilters({ problemIds: ["t1-01"] }, { scopes: ["type2"] }).requested, { scopes: ["type2"] });
});

test("AI history flag uses the index without reading prior Q&A and honors a pending local deletion", async () => {
  const calls = [];
  const evidence = await loadStudyEvidence(data, { action: "answer", filters: {
    scopes: ["type1"], retry: true, asked: true, sources: ["highlights"],
  } }, {
    api: async (path) => {
      calls.push(path);
      return { records: [{ id: "t1-02", turnIds: ["clearing-turn"] }], unavailable: [] };
    },
    snapshots: () => ({ "t1-01": { turns: [], dirtyTurns: [{ id: "unsaved-turn" }] }, "t1-02": { clearing: true } }),
    signal,
  });
  assert.equal(calls.length, 1);
  const query = new URL(calls[0], "https://example.com").searchParams;
  assert.equal(query.get("view"), "index");
  assert.equal(query.get("ids"), "t1-01,t1-02");
  assert.deepEqual(evidence.documents, [{ id: "t1-01", title: "결측치", source: "highlights", text: "중앙값으로 채웠다" }]);
  assert.match(renderStudyRecords("collect", evidence), /\[결측치\]\(#t1-01\)/);
});

test("a follow-up reads only the selected problems' requested Q&A; unavailable history is not treated as empty", async () => {
  const paths = [];
  const evidence = await loadStudyEvidence(data, { action: "answer", previousIds: ["t2-01"], filters: { sources: ["qa"] } }, {
    api: async (path) => {
      paths.push(path);
      return { records: [{ id: "t2-01", questions: [{ id: "turn", status: "complete", question: "왜?", answer: "설명" }] }], unavailable: [] };
    }, snapshots: noHistory, signal,
  });
  assert.equal(paths.length, 1);
  const query = new URL(paths[0], "https://example.com").searchParams;
  assert.equal(query.get("view"), "qa");
  assert.equal(query.get("ids"), "t2-01");
  assert.deepEqual(evidence.documents, [{ id: "t2-01", title: "모델링", source: "qa", text: "Q. 왜?\n\n설명" }]);

  const unavailable = await loadStudyEvidence(data, { action: "list", filters: { asked: false } }, {
    api: async () => { throw new Error("offline"); }, snapshots: noHistory, signal,
  });
  assert.deepEqual(unavailable.problems, []);
  assert.match(unavailable.limitations.join(" "), /3개/);
});

test("ordinary evidence has an input budget while an explicit whole selection includes the full note", async () => {
  const text = "긴 노트의 문장입니다. ".repeat(400);
  const long = { ...data, notes: { "t1-01": text } };
  const selection = { action: "answer", filters: { problemIds: ["t1-01"] }, question: "요약해 줘" };
  const options = { snapshots: noHistory, signal };
  const ordinary = await loadStudyEvidence(long, selection, options);
  assert.ok(studyTokenEstimate(JSON.stringify(ordinary.documents)) < STUDY_INPUT_TARGET);
  assert.ok(ordinary.documents[0].text.length < text.length);
  assert.ok(ordinary.limitations.length);
  assert.equal((await loadStudyEvidence(long, { ...selection, whole: true }, options)).documents[0].text, text);
});

test("an empty selection or local collection never produces a generation payload", async () => {
  const services = { snapshots: noHistory, signal };
  const filters = { problemIds: ["t1-01"] };
  const collection = await prepareStudyReply(data, { action: "collect", filters }, "모아 줘", services);
  assert.ok(collection.answer.includes(note));
  assert.equal(collection.context, undefined);

  const empty = await prepareStudyReply(data, {
    action: "answer", filters: { ...filters, status: "passed" },
  }, "요약", services);
  assert.match(empty.answer, /기록이 없습니다/);
  assert.equal(empty.context, undefined);

  const prompt = await prepareStudyReply(data, { action: "answer", filters }, "요약", services);
  assert.equal(prompt.answer, undefined);
  assert.deepEqual(prompt.scope.ids, ["t1-01"]);
  assert.deepEqual(prompt.scope.selection.filters.sources, ["notes"]);
  assert.deepEqual(prompt.context.documents.map(item => item.text), [note]);
  assert.deepEqual(filters, { problemIds: ["t1-01"] });
});
