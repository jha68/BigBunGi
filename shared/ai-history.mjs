import { head } from "./ai-limits.mjs";

// Older requests already contain plain pairs without UI status or metadata.
export function completedHistory(history = []) {
  return history
    .filter((turn) => (turn.status === undefined || turn.status === "complete") &&
      !turn.error && typeof turn.answer === "string" && turn.answer.trim())
    .map(({ question, answer }) => ({ question, answer }));
}

export function chatHistory(history) {
  return completedHistory(history).slice(-6)
    .map(({ question, answer }) => ({ question, answer: head(answer, 24000) }));
}
