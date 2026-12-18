import { recoveryMessage, validAIRequestId } from "../../shared/ai-recovery.mjs";
import { AI_TRANSFER_VERSION } from "../../shared/service-policy.mjs";
import { AI_REQUEST_MAX_BYTES } from "../../shared/ai-limits.mjs";
import { chatHistory, completedHistory } from "../../shared/ai-history.mjs";

export const storedNoteRequestKey = (accountId, pid) =>
  `bigbungi.saas.${accountId}.note-request.${pid}`;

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
      throw Object.assign(
        new Error(
          timeout.aborted
            ? "서버 응답이 늦어지고 있습니다. 잠시 후 다시 시도해 주세요."
            : "서버에 연결하지 못했습니다. 인터넷 연결을 확인하고 다시 시도해 주세요.",
        ),
        { status: 0 },
      );
    }
    let value;
    try {
      value = await response.json();
    } catch {
      throw Object.assign(
        new Error("서버 응답을 확인하지 못했습니다. 잠시 후 다시 시도하거나 문의해 주세요."),
        { status: response.status },
      );
    }
    if (!value || typeof value !== "object")
      throw Object.assign(new Error("서버 응답 형식이 올바르지 않습니다. 다시 연결해 주세요."), {
        status: response.status,
      });
    if (!response.ok) {
      if (response.status === 401 || value.error?.startsWith("로그인 계정이 바뀌었습니다"))
        window.dispatchEvent(new Event("bigbungi-account-changed"));
      let message = value.error || "요청을 완료하지 못했습니다.";
      if (path === "/ai" && response.status === 429) {
        const seconds = Number(response.headers.get("Retry-After"));
        if (Number.isSafeInteger(seconds) && seconds > 0 && seconds <= 86400) {
          // A relative wait would be misleading when a saved conversation is re-opened later.
          const retryAt = new Date(Date.now() + seconds * 1000);
          message += " 재시도 가능 시각은 " + retryAt.toLocaleString("ko-KR") + "입니다.";
        }
      }
      throw Object.assign(new Error(message), {
        status: response.status,
        ...value,
      });
    }
    return value;
  };
}

function prepareAIRequest(requestId, params) {
  const { task, context, question, instructions, conversationId, epoch } = params;
  const notes = task === "notes";
  const skipHistory = task === "study-filtered" || (task === "study" && context?.highlightOnly);
  const history = notes
    ? completedHistory(params.history)
    : skipHistory
      ? []
      : chatHistory(params.history);
  const request = notes
    ? { requestId, task, history, instructions, conversationId, epoch }
    : { requestId, task, context, question, history, conversationId, epoch };
  request.transferProvider = params.transferProvider;
  request.transferVersion = AI_TRANSFER_VERSION;
  const encoder = new TextEncoder();
  // Measure exactly what accountApi serializes, including JSON escapes and UTF-8.
  // Chat can omit old pairs. A note must cover every successful turn.
  for (;;) {
    const body = JSON.stringify(request);
    if (encoder.encode(body).byteLength <= AI_REQUEST_MAX_BYTES) return body;
    if (notes || !history.length) {
      const message = notes
        ? "완료된 대화 전체가 노트 생성 한도를 초과했습니다. 일부 문답만으로 노트를 만들 수 없습니다."
        : task === "study-filtered" || task === "study"
          ? "참고 기록이 너무 깁니다. 문제나 자료 범위를 줄여 주세요."
          : "첨부 내용이 너무 큽니다. 실행 결과 첨부를 끄거나 코드를 줄여 주세요.";
      throw Object.assign(new Error(message + " 횟수는 차감되지 않았습니다."), {
        status: 413,
        terminal: true,
      });
    }
    history.shift();
  }
}

// Keep the exact payload and request ID only while the outcome is uncertain.
export function createServerAI(api, refresh) {
  const attempts = new Map();
  function checkRecovery(result) {
    const message = recoveryMessage(result.status);
    if (message) throw Object.assign(new Error(message), { unavailable: result.status });
  }
  return async (params) => {
    const logicalId = params.requestId || (params.recoveryOnly ? null : crypto.randomUUID());
    if (!validAIRequestId(logicalId))
      throw Object.assign(new Error("AI 요청 번호를 확인할 수 없습니다."), { terminal: true });
    let requestCancel;
    const complete = (result) => {
      if (typeof result.text !== "string" || !result.text.trim())
        throw new Error("완료된 AI 답변을 확인하지 못했습니다. 다시 시도해 주세요.");
      attempts.delete(logicalId);
      params.onText?.(result.text);
      return result;
    };
    try {
      if (params.signal?.aborted) throw new DOMException("Aborted", "AbortError");
      const previous = await api("/ai/" + logicalId, undefined, undefined, { signal: params.signal });
      checkRecovery(previous);
      if (previous.status === "succeeded") return complete(previous);
      if (["failed", "cancelled"].includes(previous.status))
        throw Object.assign(
          new Error("이전 요청은 차감 없이 종료됐습니다. 다시 시도하면 새 요청을 보냅니다."),
          { terminal: true },
        );
      if (previous.status === "pending")
        throw Object.assign(new Error("같은 요청을 처리 중입니다. 잠시 후 다시 확인해 주세요."), {
          pending: true,
        });
      if (params.signal?.aborted)
        throw Object.assign(new DOMException("Aborted", "AbortError"), {
          terminal: true,
        });
      if (previous.status !== "new")
        throw new Error("이전 요청 상태를 확인하지 못했습니다. 다시 시도해 주세요.");
      if (params.recoveryOnly)
        throw Object.assign(new Error("복구할 답변이 없습니다. 무료 AI 횟수를 모두 사용했습니다."), {
          terminal: true,
        });
      const body = attempts.get(logicalId) ?? prepareAIRequest(logicalId, params);
      // Show the exact serialized attempt (including retries), never newly read evidence.
      // Recovery of an already completed answer above requires no new transfer.
      if (!params.authorizeTransfer || !params.transferProvider)
        throw new Error("AI 전송 동의를 확인할 수 없습니다. 화면을 새로고침해 주세요.");
      await params.authorizeTransfer(JSON.parse(body));
      params.signal?.throwIfAborted();
      params.beforeSend?.();
      attempts.set(logicalId, body);
      // Cancellation is acknowledged by the server, including the complete/cancel race.
      const cancellation = new Promise((resolve) => {
        requestCancel = () =>
          resolve(
            api(`/ai/${logicalId}/cancel`, "POST", {}).then((value) => {
              checkRecovery(value);
              if (value.status === "succeeded") return value;
              if (!["cancelled", "failed"].includes(value.status))
                throw new Error("중지 결과를 확인하지 못했습니다. 다시 시도해 주세요.");
              throw Object.assign(new DOMException("Aborted", "AbortError"), {
                terminal: true,
              });
            }),
          );
        params.signal?.addEventListener("abort", requestCancel, { once: true });
      });
      const operation = api("/ai", "POST", JSON.parse(body));
      const result = await Promise.race([operation, cancellation]);
      checkRecovery(result);
      return complete(result);
    } catch (error) {
      const rejected =
        error.status >= 400 &&
        error.status < 500 &&
        error.status !== 408 &&
        !error.pending &&
        !params.signal?.aborted;
      if (error.terminal || error.unavailable || rejected) attempts.delete(logicalId);
      throw error;
    } finally {
      if (requestCancel) params.signal?.removeEventListener("abort", requestCancel);
      refresh?.();
    }
  };
}
