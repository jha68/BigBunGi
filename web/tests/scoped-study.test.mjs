import assert from "node:assert/strict";
import { test } from "node:test";
import { resolveStudyFilters, STUDY_INPUT_TARGET, studyTokenEstimate } from "../../shared/study-filters.mjs";
import { noteHash } from "../src/note-highlights.js";
import { loadStudyEvidence, renderStudyRecords } from "../src/scoped-study.js";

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
