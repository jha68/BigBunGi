// A retry, a cancellation and the saved turn must refer to the same request.
export function validAIRequestId(id) {
  return typeof id === "string" && /^[a-zA-Z0-9_-]{8,120}$/.test(id);
}

const RECOVERY_HOURS = 24;
export const AI_RECOVERY_SECONDS = RECOVERY_HOURS * 60 * 60;

export function recoveryMessage(status) {
  if (status === "deleted")
    return "삭제된 답변입니다. 같은 요청으로 다시 생성하거나 차감하지 않습니다. 새 질문을 작성해 주세요.";
  if (status === "expired")
    return `답변 복구 기간(${RECOVERY_HOURS}시간)이 지났습니다. 저장된 대화를 확인하거나 새 질문을 작성해 주세요.`;
  return null;
}
