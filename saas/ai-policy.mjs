import {
  MAX_QUESTION_CHARS,
  MAX_ANSWER_CHARS,
  MAX_NOTE_INSTRUCTION_CHARS,
  MAX_CODE_CHARS,
} from "../shared/ai-limits.mjs";

// Coarse abuse guard per Cloudflare location. D1 enforces the shared rolling limit.
export const AI_GENERATION_RATE = { limit: 20, period: 60 };
export const MAX_PENDING = 2;

const record = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const text = (value, max) => typeof value === "string" && value.length <= max;

export function validAIInput({ task, conversationId, question, context, history, instructions }) {
  const study = task === "study" || task === "study-filtered";
  if (study !== (conversationId === "home")) return false;
  if (
    !history.every(
      (turn) =>
        record(turn) &&
        text(turn.question, MAX_QUESTION_CHARS) &&
        text(turn.answer, MAX_ANSWER_CHARS) &&
        (turn.status === undefined || ["complete", "pending", "error"].includes(turn.status)),
    )
  )
    return false;
  if (task === "notes") return text(instructions, MAX_NOTE_INSTRUCTION_CHARS);
  if (!text(question, MAX_QUESTION_CHARS) || !question.trim() || !record(context)) return false;
  if (task === "study-filtered") return true; // makeHomeAnswer validates the selected documents.
  if (task === "study") return context.scope === "study" && Array.isArray(context.problems);
  if (
    task !== "chat" ||
    !record(context.problem) ||
    context.problem.id !== conversationId ||
    !text(context.currentCode, MAX_CODE_CHARS)
  )
    return false;
  if (
    context.examReview !== undefined &&
    (!conversationId.startsWith("r") || !record(context.examReview))
  )
    return false;
  return context.lastExecution === undefined || record(context.lastExecution);
}
