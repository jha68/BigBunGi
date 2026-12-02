import React, {
  createContext,
  useContext,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import { flushSync } from "react-dom";
import {
  accountApi,
  accountStorage,
  readStored,
  createServerAI,
} from "./saas-client.js";
import { normalizeState, sameState, downloadState } from "./sync.js";
import "./saas.css";

const Context = createContext(null);
export const useSaaS = () => useContext(Context);
export default function SaaSGate({ children }) {
  const [identity, setIdentity] = useState(null),
    [error, setError] = useState(""),
    [status, setStatus] = useState("saved");
  const [plans, setPlans] = useState(false),
    [rights, setRights] = useState(null);
  const current = useRef(null),
    timer = useRef(null),
    saving = useRef(null),
    beforeLogout = useRef(null);
  const reset = useCallback(() => {
    clearTimeout(timer.current);
    current.current = null;
    // Remove account data and unload guards before navigation, even in a dirty old tab.
    flushSync(() => {
      setIdentity(null);
      setRights(null);
      setError("");
    });
    location.reload();
  }, []);
  const registerBeforeLogout = useCallback((handler) => {
    beforeLogout.current = handler;
    return () => {
      if (beforeLogout.current === handler) beforeLogout.current = null;
    };
  }, []);
  useEffect(() => {
    let live = true;
    (async () => {
      const session = await accountApi()("/session");
      const user = session.user,
        storage = accountStorage(user?.id),
        api = accountApi(user?.id);
      const remote = user
        ? await api("/state")
        : { state: readStored(storage.practice), revision: 0 };
      if (!live) return;
      const identity = {
        user,
        storage,
        api,
        initialState: normalizeState(remote.state || {}),
        testMode: session.testMode,
        features: session.features || { ai: false, payments: false },
      };
      current.current = {
        ...identity,
        snapshot: identity.initialState,
        baseline: identity.initialState,
        revision: remote.revision,
        blocked: false,
      };
      identity.serverAI = createServerAI(api, () => refresh());
      const previousAccount = localStorage.getItem("bigbungi.saas.account");
      const account = user?.id || "guest";
      localStorage.setItem("bigbungi.saas.account", account);
      if (previousAccount !== account)
        localStorage.setItem(
          "bigbungi.saas.session-event",
          crypto.randomUUID(),
        );
      setRights(session.entitlements);
      setIdentity(identity);
    })().catch((err) => {
      if (live) setError(err.message);
    });
    const storageChanged = (event) => {
      if (event.key === "bigbungi.saas.session-event") reset();
    };
    window.addEventListener("storage", storageChanged);
    window.addEventListener("bigbungi-account-changed", reset);
    const focused = () => {
      if (document.visibilityState === "visible") refresh();
    };
    document.addEventListener("visibilitychange", focused);
    const warning = (event) => {
      const c = current.current;
      if (c?.user && !sameState(c.snapshot, c.baseline)) {
        event.preventDefault();
        event.returnValue = "";
      }
    };
    window.addEventListener("beforeunload", warning);
    return () => {
      live = false;
      clearTimeout(timer.current);
      window.removeEventListener("storage", storageChanged);
      window.removeEventListener("bigbungi-account-changed", reset);
      window.removeEventListener("beforeunload", warning);
      document.removeEventListener("visibilitychange", focused);
    };
  }, [reset]);
  async function refresh() {
    const c = current.current;
    if (!c) return;
    try {
      const session = await c.api("/session");
      if (session.user?.id !== c.user?.id) {
        reset();
        return;
      }
      setRights(session.entitlements);
      const features = session.features || { ai: false, payments: false };
      setIdentity((previous) => previous && ({ ...previous, features, testMode: session.testMode }));
    } catch {
      /* Keep the last known balance until the next successful refresh. */
    }
  }
  async function flush() {
    const c = current.current;
    if (!c?.user) return true;
    if (saving.current) return saving.current;
    if (c.blocked) return false;
    saving.current = (async () => {
      while (!sameState(c.snapshot, c.baseline)) {
        const sent = c.snapshot;
        setStatus("saving");
        try {
          const result = await c.api("/state", "PUT", {
            revision: c.revision,
            state: sent,
          });
          c.revision = result.revision;
          c.baseline = sent;
          setError("");
          setStatus("saved");
        } catch (err) {
          c.blocked = true;
          setError(err.message);
          setStatus(err.status === 409 ? "conflict" : "error");
          return false;
        }
      }
      return true;
    })().finally(() => {
      saving.current = null;
    });
    return saving.current;
  }
  const changed = useCallback((state) => {
    const c = current.current;
    if (!c || sameState(c.snapshot, state)) return;
    c.snapshot = normalizeState(state);
    if (c.user && !c.blocked) {
      setStatus("pending");
      clearTimeout(timer.current);
      timer.current = setTimeout(flush, 500);
    }
  }, []);
  async function logout() {
    if (beforeLogout.current && !(await beforeLogout.current())) {
      setError("AI 대화를 저장한 뒤 로그아웃할 수 있습니다.");
      return;
    }
    if (!(await flush())) return;
    const c = current.current;
    try {
      await c.api("/logout", "POST", {});
      clearTimeout(timer.current);
      localStorage.removeItem(c.storage.practice);
      localStorage.removeItem(c.storage.mock);
      for (const key of Object.keys(sessionStorage))
        if (key.startsWith(`bigbungi.saas.${c.user.id}.`))
          sessionStorage.removeItem(key);
      localStorage.setItem("bigbungi.saas.session-event", crypto.randomUUID());
      current.current = null;
      setIdentity(null);
      location.assign("/");
    } catch (err) {
      setError(err.message);
    }
  }
  if (!identity)
    return (
      <main className="saas-loading">
        <h1>빅분기 연습실</h1>
        {error ? (
          <>
            <p role="alert">{error}</p>
            <button onClick={reset}>다시 연결</button>
          </>
        ) : (
          <p>계정과 학습 기록 확인 중…</p>
        )}
      </main>
    );
  const controls = {
    saas: true,
    user: identity.user,
    settingsApi: identity.user ? identity.api : null,
    registerBeforeLogout,
    status,
    error,
    logout,
    backup: () => downloadState(current.current.snapshot),
    retry: () => {
      if (status === "conflict") return;
      current.current.blocked = false;
      flush();
    },
  };
  const value = {
    ...identity,
    rights,
    refresh,
    openPlans: () => setPlans(true),
    logout,
    status,
    error,
  };
  return (
    <Context.Provider value={value}>
      {children(identity.initialState, changed, controls, identity)}
      {plans && <Plans onClose={() => setPlans(false)} />}
      <PaymentReturn />
    </Context.Provider>
  );
}

export function SaaSAccount() {
  const saas = useSaaS();
  if (!saas) return null;
  return (
    <div className="saas-account">
      {saas.user && (
        <small role="status">
          {
            {
              saved: "서버 저장됨",
              saving: "저장 중…",
              pending: "저장 대기",
              error: "저장 실패",
              conflict: "기록 충돌",
            }[saas.status]
          }
        </small>
      )}
      {saas.user ? (
        <>
          <span>
            {saas.user.name || saas.user.email} · AI {saas.rights?.total ?? 0}회
          </span>
          <button onClick={saas.openPlans}>이용권</button>
          <button onClick={saas.logout} aria-label="로그아웃">
            로그아웃
          </button>
        </>
      ) : (
        <>
          <span>비회원 무료 학습</span>
          <a href="/api/auth/google">Google 로그인</a>
          <button onClick={saas.openPlans}>이용권</button>
        </>
      )}
    </div>
  );
}
export function AdSlot({ eligible }) {
  const saas = useSaaS();
  if (!saas || !eligible || saas.rights?.adFree) return null;
  return (
    <aside className="saas-ad" aria-label="광고" data-ad-slot="learning">
      <small>광고</small>
      <span>빅분기 · 모든 문제와 모의시험을 무료로 연습하세요</span>
      <button onClick={saas.openPlans}>광고 제거</button>
    </aside>
  );
}
let sdk;
async function tossSdk() {
  if (window.TossPayments) return window.TossPayments;
  sdk ||= new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = "https://js.tosspayments.com/v2/standard";
    script.onload = () => resolve(window.TossPayments);
    script.onerror = () => {
      sdk = null;
      reject(new Error("결제창을 불러오지 못했습니다."));
    };
    document.head.append(script);
  });
  return sdk;
}
function Plans({ onClose }) {
  const saas = useSaaS(),
    dialog = useRef(null);
  const [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [orders, setOrders] = useState([]);
  useEffect(() => {
    dialog.current.showModal();
    if (saas.user)
      saas
        .api("/billing/orders")
        .then((x) => setOrders(x.orders))
        .catch((err) => setError(err.message));
  }, []);
  async function purchase(product) {
    setBusy(true);
    setError("");
    try {
      const order = await saas.api("/billing/orders", "POST", { product });
      const payment = (await tossSdk())(order.clientKey).payment({
        customerKey: order.customerKey,
      });
      if (product === "subscription")
        await payment.requestBillingAuth({
          method: "CARD",
          successUrl: order.successUrl,
          failUrl: order.failUrl,
        });
      else
        await payment.requestPayment({
          method: "CARD",
          amount: { currency: "KRW", value: order.amount },
          orderId: order.orderId,
          orderName: "BigBunGi 광고 영구 제거 + AI 30회",
          successUrl: order.successUrl,
          failUrl: order.failUrl,
        });
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }
  async function action(path, value = {}) {
    setBusy(true);
    setError("");
    try {
      await saas.api(path, "POST", value);
      await saas.refresh();
      setOrders((await saas.api("/billing/orders")).orders);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }
  const r = saas.rights;
  return (
    <dialog
      ref={dialog}
      className="saas-plans"
      onCancel={onClose}
      aria-labelledby="plans-title"
    >
      <button className="saas-close" onClick={onClose} aria-label="이용권 닫기">
        닫기
      </button>
      <h2 id="plans-title">학습은 무료, AI는 필요할 때</h2>
      <p>
        비회원도 50문제·모의시험 11회차·Python 실행·채점·수동 노트를 무료로
        이용합니다.
      </p>
      {!saas.features.payments ? (
        <p className="saas-test">결제 서비스는 준비 중입니다. 무료 학습과 계정 저장을 이용할 수 있습니다.</p>
      ) : saas.testMode && <p className="saas-test">테스트 결제 환경입니다.</p>}
      {!saas.features.ai && <p className="saas-test">AI 서비스는 준비 중입니다. 가입 시 받은 AI 10회는 보관되며, 서비스 연결 후 사용할 수 있습니다.</p>}
      {saas.user ? (
        <p>
          AI 잔여: 월 구독 {r?.monthly || 0}회 + 가입·구매 {r?.permanent || 0}회
        </p>
      ) : (
        <p>
          <a href="/api/auth/google">Google로 가입하고 AI 10회 받기</a> · 계정당
          한 번
        </p>
      )}
      <div className="saas-products">
        <article>
          <h3>광고 영구 제거</h3>
          <strong>4,900원 · 한 번</strong>
          <p>계정 광고 영구 제거 + AI 30회 추가</p>
          <button
            disabled={busy || !saas.user || !saas.features.payments || r?.permanentAdFree}
            onClick={() => purchase("ad_free")}
          >
            {r?.permanentAdFree ? "보유 중" : "일회 구매"}
          </button>
        </article>
        <article>
          <h3>AI 월 구독</h3>
          <strong>월 6,900원</strong>
          <p>결제 주기마다 AI 200회 + 구독 기간 광고 제거</p>
          <p>
            광고 영구 제거 구매자의 생애 첫 구독 첫 달 4,900원. 이후
            갱신·재구독은 6,900원입니다.
          </p>
          <button
            disabled={
              busy ||
              !saas.user ||
              !saas.features.payments ||
              r?.subscription?.period_end > Date.now() / 1000
            }
            onClick={() => purchase("subscription")}
          >
            구독 시작 · 첫 달 {(r?.firstMonthPrice || 6900).toLocaleString()}원
          </button>
        </article>
      </div>
      <p>
        AI 질문·노트 생성은 정상 완료 시 합산 1회 사용합니다. 월 구독분을 먼저
        사용하고 가입·구매 잔여분은 보존합니다. 월 구독 잔여분은 다음 결제
        주기로 이월되지 않습니다.
      </p>
      <p>
        자동 구독 전환은 없습니다. 구독을 선택하면 매월 자동 결제되며 해지는
        결제 기간 말에 적용됩니다. 작성한 노트와 영구 광고 제거 구매 권리는
        유지됩니다.
      </p>
      {r?.subscription?.period_end > Date.now() / 1000 && (
        <p>
          이용 기간:{" "}
          {new Date(r.subscription.period_end * 1000).toLocaleDateString(
            "ko-KR",
          )}
          까지 ·{" "}
          {r.subscription.status === "cancelling" ? (
            "해지 예약됨"
          ) : (
            <button disabled={busy} onClick={() => action("/billing/cancel")}>
              기간 말에 구독 해지
            </button>
          )}
        </p>
      )}
      {orders.length > 0 && (
        <details>
          <summary>결제 내역·전액 환불</summary>
          <p>
            전액 환불 시 해당 구매의 광고 제거와 남은 AI 횟수가 회수됩니다.
            노트는 유지됩니다.
          </p>
          {orders.map((o) => (
            <p key={o.id}>
              {o.product === "ad_free" ? "광고 영구 제거" : "AI 구독"} ·{" "}
              {o.amount.toLocaleString()}원 · {o.status}{" "}
              {o.status === "paid" && (
                <button
                  disabled={busy || !saas.features.payments}
                  onClick={() => {
                    if (
                      confirm(
                        "이 결제를 전액 환불하고 해당 이용권을 회수할까요?",
                      )
                    )
                      action("/billing/refund", { orderId: o.id });
                  }}
                >
                  전액 환불
                </button>
              )}
              {o.status === "pending" && (
                <button
                  disabled={busy || !saas.features.payments}
                  onClick={() =>
                    action("/billing/reconcile", { orderId: o.id })
                  }
                >
                  결제 결과 확인
                </button>
              )}
            </p>
          ))}
        </details>
      )}
      {error && <p role="alert">{error}</p>}
    </dialog>
  );
}
function PaymentReturn() {
  const saas = useSaaS(),
    [message, setMessage] = useState(""),
    started = useRef(false),
    [retry, setRetry] = useState(0);
  useEffect(() => {
    if (!location.pathname.startsWith("/billing/") || started.current) return;
    started.current = true;
    if (!saas.features.payments) {
      setMessage("결제 서비스는 준비 중입니다. 무료 학습은 계속 이용할 수 있습니다.");
      return;
    }
    if (location.pathname === "/billing/fail") {
      setMessage(
        "결제가 완료되지 않았습니다. 이용권에서 다시 시도할 수 있습니다.",
      );
      return;
    }
    if (!saas.user) {
      setMessage("결제를 시작한 계정으로 로그인해 주세요.");
      return;
    }
    const params = new URLSearchParams(location.search);
    const billing = location.pathname === "/billing/billing-success";
    setMessage("결제 결과 확인 중…");
    saas
      .api(
        billing ? "/billing/authorize" : "/billing/confirm",
        "POST",
        billing
          ? {
              orderId: params.get("orderId"),
              authKey: params.get("authKey"),
              customerKey: params.get("customerKey"),
            }
          : {
              orderId: params.get("orderId"),
              paymentKey: params.get("paymentKey"),
              amount: Number(params.get("amount")),
            },
      )
      .then(async (result) => {
        setMessage(
          result.order.status === "paid"
            ? "결제가 완료됐습니다."
            : "결제 상태: " + result.order.status,
        );
        history.replaceState(null, "", "/");
        await saas.refresh();
      })
      .catch((err) => setMessage(err.message));
  }, [retry]);
  if (!message) return null;
  return (
    <div className="saas-payment-result" role="status">
      <span>{message}</span>
      <button
        disabled={!saas.features.payments}
        onClick={() => {
          started.current = false;
          setRetry((x) => x + 1);
        }}
      >
        다시 확인
      </button>
      <button
        onClick={() => {
          history.replaceState(null, "", "/");
          setMessage("");
        }}
      >
        닫기
      </button>
    </div>
  );
}
