import { normalizeStudyQuestion, progressFilters, requestedSources, restrictSources, SOURCE_CLARIFICATION } from "../../shared/study-sources.mjs";
import { STUDY_SCOPES } from "../../shared/study-filters.mjs";
export { SOURCE_CLARIFICATION };

// Propose only explicit filters. planStudySelection resolves them against the
// user's choices and previous selection before any learning records are read.
function problemFilters(text) {
  const ids = new Set(text.match(/\b(?:t[123]|r(?:0[2-9]|1[0-2]))-\d{2}\b/g));
  const scopes = new Set();
  const filters = {};
  const practice = /연습 문제|연습문제|문제은행|\bpractice\b/.test(text);
  const rounds = [...text.matchAll(/\b(0?[2-9]|1[0-2])\s*회(?:차)?(?!\s*(?:이상|이하|미만|초과))(?:\s*모의시험)?(?:의)?(?:\s*(\d{1,2})\s*번)?/g)];
  const mock = rounds.length > 0 || /모의\s*(?:시험|고사)|\bmock\b/.test(text);
  for (const [, round, number] of rounds) {
    const prefix = "r" + round.padStart(2, "0") + "-";
    if (number) ids.add(prefix + number.padStart(2, "0"));
    else {
      // The first four mock exams have fourteen questions, later ones have six.
      for (let i = 1; i <= (Number(round) <= 5 ? 14 : 6); i++)
        ids.add(prefix + String(i).padStart(2, "0"));
    }
  }
  if (!mock || practice) {
    for (const [, type, number] of text.matchAll(/\b([123])\s*유형(?:\s*의)?(?:\s*(\d{1,2})\s*(?:번|문제))?/g)) {
      scopes.add("type" + type);
      if (number) ids.add("t" + type + "-" + number.padStart(2, "0"));
    }
    for (const [, type] of text.matchAll(/(?:\btype\s*|작업형\s*)([123])\b/g)) scopes.add("type" + type);
  }
  if (/전체\s*문제|모든\s*문제|\ball problems\b/.test(text) && !scopes.size && !practice && !mock)
    filters.scopes = Object.keys(STUDY_SCOPES);
  else {
    if (practice && !scopes.size) {
      for (const scope of Object.keys(STUDY_SCOPES)) if (scope !== "mock") scopes.add(scope);
    }
    if (mock) scopes.add("mock");
    if (scopes.size) filters.scopes = [...scopes];
  }
  if (ids.size) filters.problemIds = [...ids].slice(0, 200);
  return filters;
}

function actionFor(text, filters) {
  // Synthesis and topic searches take precedence over e.g. "모아서 요약".
  if (/요약|정리|종합|공통점|비교|설명|추천|분석|이유|차이|관련|언급|대해|공부|도와|\b(?:summari[sz]e|summary|explain|recommend|compare|analy[sz]e|about|mentioning|containing|related)\b/.test(text))
    return "answer";
  if (filters.sources && /모아|모으|그대로|원문|보여|보기|추려|꺼내|나열|\b(?:collect|show|verbatim|display)\b/.test(text))
    return "collect";
  if (/목록|몇\s*(?:개|문제)|개수|몇이나|문제\s*(?:보기|보여|찾아|알려)|\b(?:list|count|how many)\b/.test(text) ||
      (!filters.sources && Object.keys(filters).length && /문제|보여|찾아|다시\s*풀기|\bproblems?\b/.test(text)))
    return "list";
  return "answer";
}

export function planStudyQuestion(question) {
  const text = normalizeStudyQuestion(question);
  if (!text || /^(?:안녕(?:하세요)?|hello|hi)[!?.]*$/.test(text)) return { action: "clarify" };
  const filters = problemFilters(text);
  progressFilters(text, filters);
  requestedSources(text, filters);
  const action = actionFor(text, filters);
  // A list may later be reused as a follow-up scope. Pure metadata lookups
  // (e.g. "problems without notes") have no source to restrict.
  const strictSource = action === "list" && !filters.sources ? undefined : restrictSources(text, filters);
  if (strictSource === "clarify") return { action: "clarify", message: SOURCE_CLARIFICATION };
  return {
    action,
    ...(strictSource ? { strictSource } : {}),
    filters,
    whole: /전체|모든|모두|전부|빠짐없이|\b(?:all|every|entire)\b/.test(text),
    followUp: /그\s*중|그\s*문제|아까|방금|앞서|위의|\b(?:those|these|among them|previous)\b/.test(text),
  };
}
