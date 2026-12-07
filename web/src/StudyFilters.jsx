import { SlidersHorizontal } from "lucide-react";
import { useState } from "react";
import { STUDY_SCOPES, STUDY_SOURCES, STUDY_STATUS, problemScope, studyFilterLabels } from "../../shared/study-filters.mjs";
import { STUDY_SHORTCUTS } from "./scoped-study.js";
import { MOCK_CONTENT } from "./mock-exam.js";

export default function StudyFilters({ filters, onChange, disabled, catalog, loadMock, onShortcut }) {
  const [mockProblems, setMockProblems] = useState(null);
  const [mockLoading, setMockLoading] = useState(false);
  async function loadMockProblems() {
    if (!loadMock || mockLoading || mockProblems) return;
    setMockLoading(true);
    try {
      const index = await loadMock(`${MOCK_CONTENT}/index.json`);
      const rounds = await Promise.all(index.map(({ round }) => loadMock(`${MOCK_CONTENT}/rounds/${round}.json`)));
      setMockProblems(rounds.flatMap(({ round, questions }) => questions.map(({ id, title }, index) => ({ id, title: `${round}회 ${index + 1}번 · ${title}` }))));
    } catch {
      setMockProblems(null);
    } finally {
      setMockLoading(false);
    }
  }
  function change(key, value) {
    const next = { ...filters };
    if (value === "" || value === undefined || (Array.isArray(value) && !value.length)) delete next[key];
    else next[key] = value;
    if (key === "scopes" && next.scopes && next.problemIds && !next.scopes.includes(problemScope(next.problemIds[0])))
      delete next.problemIds;
    if (key === "scopes" && next.scopes?.includes("mock")) loadMockProblems();
    onChange(next);
  }
  function toggle(key, value) {
    const items = filters[key] || [];
    change(key, items.includes(value) ? items.filter((item) => item !== value) : [...items, value]);
  }
  const titles = Object.fromEntries([...catalog, ...(mockProblems || [])].map(({ id, title }) => [id, title]));
  const current = studyFilterLabels(filters, titles);
  return (
    <div className="study-controls">
      <div className="study-shortcuts" aria-label="빠른 학습 기록 조회">
        {STUDY_SHORTCUTS.map(({ label, selection }) => (
          <button key={label} type="button" disabled={disabled} onClick={() => onShortcut(label, selection)}>{label}</button>
        ))}
      </div>
      <details className="study-filters">
        <summary><SlidersHorizontal size={14} /> 참고 범위 <span>{current.length ? current.join(" · ") : "자동"}</span></summary>
        <div className="study-filter-options">
          <fieldset disabled={disabled}>
            <legend>문제 범위</legend>
            {Object.entries(STUDY_SCOPES).map(([id, label]) => (
              <label key={id}><input type="checkbox" checked={!!filters.scopes?.includes(id)} onChange={() => toggle("scopes", id)} />{label}</label>
            ))}
          </fieldset>
          <fieldset disabled={disabled}>
            <legend>문제 조건</legend>
            {[["retry", "다시 풀기 표시"], ["asked", "AI 질문 이력 있음"], ["hasNotes", "노트 있음"], ["hasHighlights", "형광펜 있음"]].map(([id, label]) => (
              <label key={id}><input type="checkbox" checked={!!filters[id]} onChange={(event) => change(id, event.target.checked ? true : undefined)} />{label}</label>
            ))}
            <label>풀이 상태 <select value={filters.status || ""} onChange={(event) => change("status", event.target.value)}>
              <option value="">전체</option>
              {Object.entries(STUDY_STATUS).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
            </select></label>
          </fieldset>
          <fieldset disabled={disabled}>
            <legend>참고할 자료</legend>
            {Object.entries(STUDY_SOURCES).map(([id, label]) => (
              <label key={id}><input type="checkbox" checked={!!filters.sources?.includes(id)} onChange={() => toggle("sources", id)} />{label}</label>
            ))}
          </fieldset>
          <label className="study-specific">특정 문제 <select disabled={disabled} value={filters.problemIds?.[0] || ""} onChange={(event) => change("problemIds", event.target.value ? [event.target.value] : undefined)}>
            <option value="">범위에 맞는 모든 문제</option>
            {catalog.filter(({ id }) => !filters.scopes || filters.scopes.includes(problemScope(id))).map(({ id, type, number, title }) => <option key={id} value={id}>{type}유형 {number}번 · {title}</option>)}
            {(!filters.scopes || filters.scopes.includes("mock")) && !!mockProblems?.length && <optgroup label="모의시험">
              {mockProblems.map(({ id, title }) => <option key={id} value={id}>{title}</option>)}
            </optgroup>}
          </select></label>
          {loadMock && (!filters.scopes || filters.scopes.includes("mock")) && !mockProblems && (
            <button type="button" disabled={disabled || mockLoading} onClick={loadMockProblems}>{mockLoading ? "모의시험 문항 불러오는 중…" : "모의시험 문항 불러오기"}</button>
          )}
          {!!current.length && <button type="button" disabled={disabled} onClick={() => onChange({})}>자동으로 되돌리기</button>}
        </div>
      </details>
    </div>
  );
}
