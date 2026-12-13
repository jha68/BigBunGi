// The editor and answer fields remain editable while Python runs.
export function mergeRunAnswers(previous, { problem, answers }, draft, result) {
  if (result.error || !result.answers || result.code !== (draft ?? problem.starter)) return previous;
  const current = previous[problem.id];
  let next = current;
  for (const { key } of problem.fields || []) {
    if (!Object.hasOwn(result.answers, key) || current?.[key] !== answers?.[key]) continue;
    const value = String(result.answers[key] ?? "");
    if (value !== current?.[key]) next = { ...next, [key]: value };
  }
  return next === current ? previous : { ...previous, [problem.id]: next };
}

// Each run has its own token, even if the learner re-runs identical code.
export function matchesSubmission(submission, { drafts, answers, results, running }) {
  if (!submission) return false;
  const { id, token, starter } = submission;
  const result = results[id];
  return running?.id !== id && !!result && result.token === token && !result.error &&
    result.code === (drafts[id] ?? starter) && submission.answers === answers[id];
}
