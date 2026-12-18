export const normalizeStudyQuestion = question => question.normalize("NFKC").toLowerCase().trim().replace(/\s+/g, " ");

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

export function progressFilters(text, filters) {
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

const noteTerms = /노트|메모|\bnotes?\b/;
const highlightTerms = /형광펜|하이라이트|강조한|강조된|\b(?:highlights?|highlighted)\b/;
const dialogueTerms = /대화|채팅|답변|문답|질의응답|\b(?:q&a|answers?|chats?|conversations?|dialogues?)\b/;
const questionTerms = /질문|\bquestions?\b/;

export function requestedSources(text, filters) {
  const sources = [];
  const highlights = filters.hasHighlights === undefined && highlightTerms.test(text);
  // "노트에서 형광펜 친 부분" is a request for excerpts only.
  if (noteTerms.test(text) && filters.hasNotes === undefined &&
      (!highlights || /노트\s*(?:와|랑|및|,|·)|(?:형광펜|하이라이트)\s*(?:과|와|이랑|랑|및|,|·)\s*노트|notes? and highlights?|highlights? and notes?/.test(text)))
    sources.push("notes");
  if (highlights) sources.push("highlights");
  if (dialogueTerms.test(text) || (filters.asked === undefined && questionTerms.test(text)))
    sources.push("qa");
  if (sources.length) filters.sources = sources;
}

// Never infer an allowed source from the complement of an exclusion. Recognize
// a small set of explicit requests and ask for clarification for everything else.
const sourceTerm = `(?:${[noteTerms, highlightTerms, dialogueTerms, questionTerms].map(re => re.source).join("|")})`;
const koreanExclusion = /제외|배제|생략|빼|뺀|말고|말구|없이|금지|아니라|아닌|무시|안 *(?:보내|넣|보|쓰|참고|사용|포함)|(?:(?:참고|사용|포함|전송|공유|참조|활용)하지|넣지|쓰지|보내지|보지)(?: *말고)?/;
const englishExclusion = /\b(?:without|excluding|excluded?|except(?: for)?|ignore|omit|skip|no|not|don['’]t|never)\b/;
const modifiers = /(?:(?:any|the|my|past|previous|prior|old|ai|이전|기존|예전|과거|풀이|문제별) )*/.source;
const group = sourceTerm + "(?:" + / *(?:와|과|이?랑|하고|및|그리고|and|or|[,·/&+]) */.source + modifiers + sourceTerm + ")*";
const excludedPhrase = new RegExp(
  group + / *(?:이력|내역|기록|원문|내용)? *[은는이가을를도만]? */.source + `(?:${koreanExclusion.source})` +
  "|" + englishExclusion.source + / (?:include |use |send )?/.source + modifiers + group,
  "g",
);
const onlySource = new RegExp(
  sourceTerm + / *(?:(?:원문|내용|기록|구절) *)?(?:만(?!들)|\bonly\b)/.source +
  "|" + /\b(?:only|just) /.source + modifiers + sourceTerm,
);
const danglingGroup = new RegExp(sourceTerm + / *(?:와|과|이?랑|및|하고|그리고)/.source);
export const SOURCE_CLARIFICATION = "참고할 자료를 확인해 주세요. 참고 범위에서 자료를 선택하고 ‘노트만 요약해 줘’처럼 요청해 주세요.";

export function restrictSources(text, filters = {}) {
  // These qualifiers apply to the quantity or status of problems.
  text = text.replace(/빠짐없이|\bnot (?:passed|attempted|marked for retry)\b/g, " ");
  if (!koreanExclusion.test(text) && !englishExclusion.test(text) && !onlySource.test(text)) return;
  if (/(?:제외|무시|배제|생략)하?지|빼지|\b(?:not|don['’]t) (?:exclude|omit|ignore)\b/.test(text)) return "clarify";
  const excluded = new Set();
  const positive = text.replace(excludedPhrase, (phrase) => {
    if (noteTerms.test(phrase)) excluded.add("notes");
    if (highlightTerms.test(phrase)) excluded.add("highlights");
    if (dialogueTerms.test(phrase) || questionTerms.test(phrase)) excluded.add("qa");
    return " ";
  });
  // A partial exclusion, e.g. an unnamed section of a note, cannot be
  // enforced by choosing between whole notes, excerpts and conversation pairs.
  if (koreanExclusion.test(positive) || englishExclusion.test(positive)) return "clarify";
  if (excluded.size && danglingGroup.test(positive)) return "clarify";
  const allowed = {};
  progressFilters(positive, allowed);
  requestedSources(positive, allowed);
  if (allowed.sources?.length !== 1) return "clarify";
  const [source] = allowed.sources;
  if (excluded.has(source) || (source === "notes" && excluded.has("highlights"))) return "clarify";
  // Questions and answers are stored and sent together.
  if (source === "qa" && /(?:질문|답변) *만|\b(?:questions?|answers?) only\b|\bonly (?:questions?|answers?)\b/.test(positive)
      && !/질문 *(?:과|·|및) *답변|\bquestions? and answers?\b/.test(positive))
    return "clarify";
  // "Without notes" as an exclusion doesn't require a problem to have no notes.
  for (const key of ["hasNotes", "hasHighlights", "asked"])
    if (!(key in allowed)) delete filters[key];
  filters.sources = allowed.sources;
  return source;
}
