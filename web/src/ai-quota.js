import { AI_ACCOUNT_LIMIT, AI_WINDOW_LIMIT, AI_WINDOW_SECONDS } from "../../shared/ai-limits.mjs";

const accountLimit = `계정당 총 ${AI_ACCOUNT_LIMIT}회`;
const requestLimit = `${AI_WINDOW_SECONDS / 60}분에 최대 ${AI_WINDOW_LIMIT}회`;
export const AI_BETA_POLICY = `무료 베타에서는 AI 질문과 노트 생성을 합쳐 ${accountLimit}까지 이용할 수 있습니다. 요청은 ${requestLimit}까지 가능합니다.`;

// The server temporarily reserves pending requests. A zero available balance
// alone does not mean an account has reached its lifetime limit.
export const aiExhausted = (rights) => rights?.used >= AI_ACCOUNT_LIMIT;

export function aiBalance(remaining) {
  const available = remaining == null ? accountLimit : `${AI_ACCOUNT_LIMIT}회 중 ${remaining}회 남음`;
  return `${available} · ${requestLimit}`;
}
