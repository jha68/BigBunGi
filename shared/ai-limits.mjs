// Mirrored in D1 migration 0007. All tutor features use the same account budget.
export const AI_ACCOUNT_LIMIT = 100;
export const AI_WINDOW_LIMIT = 10;
export const AI_WINDOW_SECONDS = 600;
export const AI_REQUEST_MAX_BYTES = 256 * 1024;
export const MAX_CONVERSATION_TURNS = 200;

// Text limits are JavaScript string lengths (UTF-16), separate from the UTF-8 request budget.
export const MAX_QUESTION_CHARS = 4_000;
export const MAX_ANSWER_CHARS = 60_000;
export const MAX_CODE_CHARS = 60_000;
export const MAX_NOTE_INSTRUCTION_CHARS = 2_000;

export function validAnswerText(text) {
  return typeof text === "string" && text.length <= MAX_ANSWER_CHARS && Boolean(text.trim());
}

// Avoid leaving one half of a Unicode surrogate pair in a prompt or a saved turn.
export const head = (text, limit) => text.slice(0, limit).replace(/[\uD800-\uDBFF]$/, "");
export const tail = (text, limit) => text.slice(-limit).replace(/^[\uDC00-\uDFFF]/, "");
