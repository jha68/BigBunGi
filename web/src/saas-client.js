export const SAAS_ENABLED = import.meta.env?.VITE_EDITION === "saas";
export const accountStorage = (userId = "guest") => ({
  practice: `bigbungi.saas.${userId}.practice`,
  mock: `bigbungi.saas.${userId}.mock`,
});
export function readStored(key) {
  try {
    return JSON.parse(localStorage.getItem(key)) || {};
  } catch {
    return {};
  }
}
export function accountApi(userId, fetcher = fetch) {
  return async (path, method = "GET", data, options = {}) => {
    let response;
    const timeout = AbortSignal.timeout(path === "/ai" ? 100000 : 20000);
    try {
      response = await fetcher("/api" + path, {
      method,
      credentials: "same-origin",
      cache: "no-store",
      headers: {
        ...(userId ? { "X-BigBunGi-Account": userId } : {}),
        ...(data === undefined ? {} : { "Content-Type": "application/json" }),
      },
      body: data === undefined ? undefined : JSON.stringify(data),
      ...options,
      signal: options.signal ? AbortSignal.any([options.signal, timeout]) : timeout,
    });
    } catch (error) {
      if (options.signal?.aborted) throw error;
      throw Object.assign(new Error(timeout.aborted
        ? "서버 응답이 늦어지고 있습니다. 잠시 후 다시 시도해 주세요."
        : "서버에 연결하지 못했습니다. 인터넷 연결을 확인하고 다시 시도해 주세요."), { status: 0 });
    }
    let value;
    try {
      value = await response.json();
    } catch {
      throw Object.assign(new Error("서버 응답을 확인하지 못했습니다. 잠시 후 다시 시도하거나 문의해 주세요."), { status: response.status });
    }
    if (!value || typeof value !== "object")
      throw Object.assign(new Error("서버 응답 형식이 올바르지 않습니다. 다시 연결해 주세요."), { status: response.status });
    if (!response.ok) {
      if (
        response.status === 401 ||
        value.error?.startsWith("로그인 계정이 바뀌었습니다")
      )
        window.dispatchEvent(new Event("bigbungi-account-changed"));
      throw Object.assign(
        new Error(value.error || "요청을 완료하지 못했습니다."),
        { status: response.status, ...value },
      );
    }
    return value;
  };
}

// Keep the exact payload and request ID for retries after a lost response.
export function createServerAI(api, refresh) {
  const attempts = new Map();
  const unavailable = result => {
    if (!["deleted", "expired"].includes(result.status)) return;
    throw Object.assign(new Error(result.status === "deleted"
      ? "삭제된 답변입니다. 같은 요청으로 다시 생성하거나 차감하지 않습니다. 새 질문을 작성해 주세요."
      : "답변 복구 기간(24시간)이 지났습니다. 저장된 대화를 확인하거나 새 질문을 작성해 주세요."), { unavailable: result.status });
  };
  return async (params) => {
    const logicalId = params.requestId || crypto.randomUUID();
    let attempt = attempts.get(logicalId);
    if (!attempt) {
      const { task, context, question, history, instructions, conversationId, epoch } = params;
      attempt = {
        requestId: logicalId,
        task,
        context,
        question,
        history,
        instructions,
        conversationId, epoch,
      };
      attempts.set(logicalId, attempt);
    }
    let aborted = false;
    const cancel = () => {
      aborted = true;
    };
    params.signal?.addEventListener("abort", cancel, { once: true });
    try {
      if (params.signal?.aborted)
        throw new DOMException("Aborted", "AbortError");
      const previous = await api("/ai/" + attempt.requestId);
      unavailable(previous);
      if (previous.status === "succeeded") {
        params.onText?.(previous.text);
        return previous;
      }
      if (["failed", "cancelled"].includes(previous.status))
        throw Object.assign(
          new Error(
            "이전 요청은 차감 없이 종료됐습니다. 다시 시도하면 새 요청을 보냅니다.",
          ),
          { terminal: true },
        );
      if (previous.status === "pending")
        throw Object.assign(
          new Error("같은 요청을 처리 중입니다. 잠시 후 다시 확인해 주세요."),
          { pending: true },
        );
      if (params.signal?.aborted)
        throw Object.assign(new DOMException("Aborted", "AbortError"), {
          terminal: true,
        });
      // Cancellation is acknowledged by the server, including the complete/cancel race.
      const operation = api("/ai", "POST", attempt);
      const cancellation = new Promise((resolve) => {
        const requestCancel = () =>
          resolve(
            api(`/ai/${attempt.requestId}/cancel`, "POST", {}).then((value) => {
              unavailable(value);
              if (value.status === "succeeded") return value;
              throw Object.assign(new DOMException("Aborted", "AbortError"), {
                terminal: true,
              });
            }),
          );
        params.signal?.addEventListener("abort", requestCancel, { once: true });
        attempt.removeCancel = () =>
          params.signal?.removeEventListener("abort", requestCancel);
      });
      const result = await Promise.race([operation, cancellation]);
      unavailable(result);
      if (aborted && !result.text)
        throw Object.assign(new DOMException("Aborted", "AbortError"), {
          terminal: true,
        });
      params.onText?.(result.text);
      return result;
    } catch (error) {
      if (error.terminal) attempts.delete(logicalId);
      throw error;
    } finally {
      params.signal?.removeEventListener("abort", cancel);
      attempt.removeCancel?.();
      delete attempt.removeCancel;
      refresh?.();
    }
  };
}
