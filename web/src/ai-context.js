import { head, tail, MAX_CODE_CHARS } from "../../shared/ai-limits.mjs";

function executionContext(problem, code, result) {
  const stdout = head(result.stdout || "", 6000);
  const stderr = tail(result.stderr || "", 3000);
  // Python puts the exception type and message at the end of a traceback.
  const error = tail(result.error || "", 6000);
  const rawAnswers = result.answers || {};
  const answers = {};
  for (const { key } of problem.fields || []) {
    if (!Object.hasOwn(rawAnswers, key)) continue;
    const value = rawAnswers[key];
    // Numeric answers are scalars. Never forward arbitrary data stored in answers.
    if (value === null || typeof value === "boolean" || Number.isFinite(value) ||
        (typeof value === "string" && value.length <= 256))
      answers[key] = value;
  }
  const columns = result.submission?.columns || [];
  const names = columns.slice(0, 20).map((column) => head(column, 120));
  return {
    matchesCurrentCode: result.code === code,
    stdout, stderr, error, answers,
    durationSeconds: result.duration,
    submission: result.submission ? { columns: names, rows: result.submission.rows.length } : null,
    outputMayBeTruncated:
      stdout !== (result.stdout || "") || stderr !== (result.stderr || "") ||
      error !== (result.error || "") || Object.keys(rawAnswers).length !== Object.keys(answers).length ||
      names.length !== columns.length || names.some((name, i) => name !== columns[i]),
  };
}

export function makeContext(
  problem,
  code,
  result,
  includeExecution = true,
  examReview,
) {
  if (!problem?.id) throw new Error("문제를 먼저 선택해 주세요.");
  if (code.length > MAX_CODE_CHARS)
    throw new Error("질문에 첨부할 코드는 60,000자 이내로 줄여 주세요.");
  const context = {
    problem: {
      id: problem.id,
      type: problem.type,
      title: problem.title,
      description: problem.scenario,
      requirements: problem.steps,
      answerFormat: problem.fields,
      submission: problem.submission,
      datasets: problem.files.map((file) => ({
        name: file.name,
        description: file.description,
        totalRows: file.rows,
        columns: file.columns,
        previewOnly: true,
        preview: file.preview,
      })),
    },
    currentCode: code,
    capturedAt: new Date().toISOString(),
  };
  if (examReview) context.examReview = examReview;
  if (includeExecution && result) context.lastExecution = executionContext(problem, code, result);
  return context;
}
