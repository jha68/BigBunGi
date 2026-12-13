// Per-account attempt budget at each Cloudflare location, separate from credits.
export const AI_GENERATION_RATE = { limit: 10, period: 60 };
export const MAX_PENDING = 2;

const record = value => value !== null && typeof value === "object" && !Array.isArray(value);
const text = (value, max) => typeof value === "string" && value.length <= max;

export function validAIInput({ task, conversationId, question, context, history, instructions }) {
  const study = task === "study" || task === "study-filtered";
  if (study !== (conversationId === "home")) return false;
  if (!history.every(turn => record(turn) && text(turn.question, 4000) && text(turn.answer, 60000) &&
      (turn.status === undefined || ["complete", "pending", "error"].includes(turn.status)))) return false;
  if (task === "notes") return text(instructions, 2000);
  if (!text(question, 4000) || !question.trim() || !record(context)) return false;
  if (task === "study-filtered") return true; // makeHomeAnswer validates the selected documents.
  if (task === "study") return context.scope === "study" && Array.isArray(context.problems);
  if (task !== "chat" || !record(context.problem) || context.problem.id !== conversationId ||
      !text(context.currentCode, 60000)) return false;
  if (context.examReview !== undefined &&
      (!conversationId.startsWith("r") || !record(context.examReview))) return false;
  return context.lastExecution === undefined || record(context.lastExecution);
}
