import { useEffect, useState } from "react";
import { X } from "lucide-react";
import { AI_TRANSFER_VERSION } from "../../shared/service-policy.mjs";
import { STUDY_SOURCES } from "../../shared/study-filters.mjs";
import Dialog from "./Dialog.jsx";
import { ServiceLink } from "./ServicePages.jsx";
import { AITransferNotice, transferProviders } from "./TransferNotice.jsx";
import { useSaaS } from "./saas-context.js";

function Preview({ request }) {
  const { question, context, instructions, history, task } = request;
  const documents = task === "study-filtered" ? context.documents : null;
  return (
    <div className="transfer-preview">
      <strong>이번에 보낼 자료</strong>
      {documents ? (
        <>
          <p>{new Set(documents.map(d => d.id)).size}문제 · {[...new Set(documents.map(d => STUDY_SOURCES[d.source]))].join(" · ")}</p>
          <details>
            <summary>질문과 자료 {documents.length}개 확인</summary>
            <div className="transfer-content">
              <p>{question}</p>
              {documents.map(({ id, title, source, text }, index) => (
                <div key={index}>
                  <strong>{id} · {title} · {STUDY_SOURCES[source]}</strong>
                  <pre>{text}</pre>
                </div>
              ))}
            </div>
          </details>
        </>
      ) : (
        <>
          <p>{task === "notes" ? "노트 생성 요청" : [
            "질문과 문제, 코드", context.lastExecution && "실행 결과", context.examReview && "모의시험 풀이와 채점 결과",
          ].filter(Boolean).join(" · ")}{history.length > 0 && " · 이전 문답 " + history.length + "개"}</p>
          <details>
            <summary>내용 확인</summary>
            <pre className="transfer-content">{JSON.stringify({ question, instructions, context, history }, null, 2)}</pre>
          </details>
        </>
      )}
    </div>
  );
}

function AITransferDialog({ request, needsConsent, finish }) {
  const [checked, setChecked] = useState(false);
  const provider = request.transferProvider;
  const cancel = () => finish(false);
  return (
    <Dialog className="service-dialog ai-transfer-dialog" aria-labelledby="transfer-title" onDismiss={cancel}>
      <header className="dialog-heading">
        <h2 id="transfer-title">{transferProviders[provider].label} · {needsConsent ? "국외 이전 동의" : "전송 전 확인"}</h2>
        <button className="dialog-close" type="button" aria-label="닫기" onClick={cancel}><X size={18} /></button>
      </header>
      <div className="dialog-body">
        <p>{transferProviders[provider].service}로 보낼 내용을 확인해 주세요. 개인정보나 비밀키가 있으면 취소하고 해당 내용을 지워 주세요.</p>
        <Preview request={request} />
        {needsConsent && <AITransferNotice provider={provider} />}
        <form className="service-form" onSubmit={event => {
          event.preventDefault();
          if (!needsConsent || checked) finish(true);
        }}>
          {needsConsent && <label className="service-check">
            <input type="checkbox" checked={checked} onChange={event => setChecked(event.target.checked)} required />
            <span>[선택] 개인정보 국외 이전에 동의합니다.</span>
          </label>}
          <div className="service-actions">
            <ServiceLink href="/privacy">개인정보 처리방침</ServiceLink>
            <button type="button" onClick={cancel}>취소</button>
            <button className="service-primary" type="submit" disabled={needsConsent && !checked}>전송하고 생성</button>
          </div>
        </form>
      </div>
    </Dialog>
  );
}

// The tutor serializes requests and aborts its active controller when the account changes.
export function useAITransfer(api) {
  const [pending, setPending] = useState(null);
  async function authorize(request, signal) {
    const provider = request.transferProvider;
    const { providers } = await api("/ai-consent", "GET", undefined, { signal });
    signal.throwIfAborted();
    const needsConsent = !providers.includes(provider);
    if (!needsConsent && provider !== "openai") return;
    const confirmed = await new Promise(resolve => {
      const abort = () => finish(false);
      function finish(approved) {
        signal.removeEventListener("abort", abort);
        setPending(null);
        resolve(approved);
      }
      signal.addEventListener("abort", abort, { once: true });
      setPending({ request, needsConsent, finish });
    });
    signal.throwIfAborted();
    if (!confirmed) throw Object.assign(new Error("전송을 취소했습니다."), { declined: true, terminal: true });
    if (needsConsent) {
      const result = await api("/ai-consent", "POST", {
        provider, version: AI_TRANSFER_VERSION, agreed: true,
      }, { signal });
      if (!result.providers.includes(provider)) throw new Error("동의 상태를 확인하지 못했습니다.");
    }
  }
  return { authorize, transferDialog: pending && <AITransferDialog {...pending} /> };
}

export function AITransferSettings() {
  const { api } = useSaaS();
  const [providers, setProviders] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    api("/ai-consent", "GET", undefined, { signal: controller.signal })
      .then(result => setProviders(result.providers))
      .catch(err => { if (!controller.signal.aborted) setError(err.message); });
    return () => controller.abort();
  }, [api]);
  async function withdraw(provider) {
    setBusy(true);
    setError("");
    try {
      const result = await api("/ai-consent", "DELETE", { provider });
      setProviders(result.providers);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="transfer-settings" aria-label="AI 국외 이전 동의 관리">
      <strong>AI 국외 이전 동의</strong>
      <p role="status">{providers?.length
        ? "철회하면 다음 생성부터 다시 동의해야 합니다. 기존 학습 기록과 대화는 유지됩니다."
        : providers ? "현재 동의한 AI 업체가 없습니다." : !error && "동의 내역 확인 중…"}</p>
      {providers?.map(provider => (
        <div key={provider}>
          <span>{transferProviders[provider].service}</span>
          <button onClick={() => withdraw(provider)} disabled={busy}>{transferProviders[provider].label} 동의 철회</button>
        </div>
      ))}
      {error && <p role="alert" className="service-error">{error}</p>}
    </section>
  );
}
