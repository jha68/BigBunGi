import { STUDY_SCOPES } from "../../shared/study-filters.mjs";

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

// A metadata filter never implies permission to send the matching text.
// In particular, "AI에게 질문한 문제" only requires a yes/no history lookup.
const conditions = [
  ["retry", /다시\s*풀기(?:로)?\s*(?:표시|등록)?(?:가|를)?\s*(?:없|안|하지 않|제외)|\bnot marked for retry\b/,
    /다시\s*풀기|다시\s*풀\s*문제|\bretry\b/],
  ["asked", /(?:질문|물어)(?:\s*(?:기록|이력))?(?:이|을)?\s*(?:없|안|하지 않|한 적 없|본 적 없)|안\s*물어|\b(?:never|haven't|not) asked\b/,
    /질문(?:을)?\s*(?:했|한|기록이?\s*있|이력이?\s*있)|물어(?:본|봤)|\basked\b/],
  ["hasNotes", /노트(?:가|를)?\s*(?:없|안|쓰지 않|작성하지 않)|\b(?:without|no) notes?\b/,
    /노트(?:가|를)?\s*(?:있|쓴|작성한|적은)|\bwith notes?\b/],
  ["hasHighlights", /(?:형광펜|하이라이트)(?:\s*표시)?(?:이|가|을|를)?\s*(?:없|안|치지 않)|\b(?:without|no) highlights?\b/,
    /(?:형광펜|하이라이트)(?:\s*표시)?(?:이|가|을|를)?\s*(?:있|친 문제|표시한 문제)|\bwith highlights?\b/],
];

function progressFilters(text, filters) {
  for (const [key, negative, positive] of conditions) {
    if (negative.test(text)) filters[key] = false;
    else if (positive.test(text)) filters[key] = true;
  }
  if (/미시도|안\s*(?:푼|풀어|해\s*본)|시도하지 않|풀지 않|아직 못 푼|\b(?:unstarted|unattempted|not attempted)\b/.test(text))
    filters.status = "unstarted";
  else if (/미통과|통과하지 (?:못|않)|통과 못|틀린|오답|\b(?:failed|unpassed|not passed)\b/.test(text))
    filters.status = "unpassed";
  else if (/통과|맞힌|\bpassed\b/.test(text)) filters.status = "passed";
}

function requestedSources(text, filters) {
  const sources = [];
  const highlights = filters.hasHighlights === undefined &&
    /형광펜|하이라이트|강조한|강조된|\b(?:highlights?|highlighted)\b/.test(text);
  // "노트에서 형광펜 친 부분" is a request for excerpts only.
  if (/노트|메모|\bnotes?\b/.test(text) && filters.hasNotes === undefined &&
      (!highlights || /노트\s*(?:와|랑|및|,|·)|(?:형광펜|하이라이트)\s*(?:과|와|이랑|랑|및|,|·)\s*노트|notes? and highlights?|highlights? and notes?/.test(text)))
    sources.push("notes");
  if (highlights) sources.push("highlights");
  if (/대화|답변|문답|질의응답|\b(?:q&a|answers?|chats?|conversations?)\b/.test(text) ||
      (filters.asked === undefined && /질문|\bquestions?\b/.test(text)))
    sources.push("qa");
  if (sources.length) filters.sources = sources;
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
  const text = question.toLowerCase().trim().replace(/\s+/g, " ");
  if (!text || /^(?:안녕(?:하세요)?|hello|hi)[!?.]*$/.test(text)) return { action: "clarify" };
  const filters = problemFilters(text);
  progressFilters(text, filters);
  requestedSources(text, filters);
  return {
    action: actionFor(text, filters),
    filters,
    whole: /전체|모든|모두|전부|빠짐없이|\b(?:all|every|entire)\b/.test(text),
    followUp: /그\s*중|그\s*문제|아까|방금|앞서|위의|\b(?:those|these|among them|previous)\b/.test(text),
  };
}
