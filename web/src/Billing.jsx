import { useEffect, useRef, useState } from "react";
import { X } from "lucide-react";
import Dialog from "./Dialog.jsx";
import { LoginLink } from "./ServicePages.jsx";
import { useSaaS } from "./saas-context.js";

import { AD_FREE_PRICE, FIRST_MONTH_DISCOUNT_PRICE, MONTHLY_PRICE } from "../../shared/pricing.mjs";

const won = (amount) => amount.toLocaleString("ko-KR") + "원";

export function AdSlot({ eligible }) {
  const saas = useSaaS();
  if (!saas || !eligible || saas.rights?.adFree) return null;
  return (
    <aside className="saas-ad" aria-label="광고" data-ad-slot="learning">
      <small>광고</small>
      <span>빅분기 · 모든 문제와 모의시험을 무료로 연습하세요</span>
      {!saas.offline && <button onClick={saas.openPlans}>광고 제거</button>}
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
export function Plans({ onClose }) {
  const saas = useSaaS();
  const [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [orders, setOrders] = useState([]);
  useEffect(() => {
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
  const { rights } = saas;
  const subscription = rights?.subscription;
  const subscribed = subscription?.period_end > Date.now() / 1000;
  return (
    <Dialog className="saas-plans" onDismiss={onClose} aria-labelledby="plans-title">
      <header className="dialog-heading">
        <h2 id="plans-title">학습은 무료, AI는 필요할 때</h2>
        <button className="dialog-close" onClick={onClose} aria-label="이용권 닫기">
          <X size={19} />
        </button>
      </header>
      <div className="dialog-body">
        <p>비회원도 50문제·모의시험 11회차·Python 실행·채점·수동 노트를 무료로 이용합니다.</p>
        {!saas.features.payments ? (
          <p className="saas-test">
            결제 서비스는 준비 중입니다. 무료 학습과 계정 저장을 이용할 수 있습니다.
          </p>
        ) : (
          saas.testMode && <p className="saas-test">테스트 결제 환경입니다.</p>
        )}
        {!saas.features.ai && (
          <p className="saas-test">
            {saas.features.homeAI
              ? "가입 시 받은 AI 10회는 홈의 전체 학습 AI에서 사용할 수 있습니다."
              : "AI 서비스는 준비 중입니다. 가입 시 받은 AI 10회는 보관되며, 서비스 연결 후 사용할 수 있습니다."}
          </p>
        )}
        {saas.user ? (
          <p>
            AI 잔여: 월 구독 {rights?.monthly || 0}회 + 가입·구매 {rights?.permanent || 0}회
          </p>
        ) : (
          <p>
            <LoginLink>Google로 가입하고 AI 10회 받기</LoginLink> · 계정당 한 번
          </p>
        )}
        <div className="saas-products">
          <article>
            <h3>광고 영구 제거</h3>
            <strong>{won(AD_FREE_PRICE)} · 한 번</strong>
            <p>계정 광고 영구 제거 + AI 30회 추가</p>
            <div className="plan-action">
              <button
                disabled={busy || !saas.user || !saas.features.payments || rights?.permanentAdFree}
                onClick={() => purchase("ad_free")}
              >
                {rights?.permanentAdFree ? "보유 중" : "일회 구매"}
              </button>
            </div>
          </article>
          <article>
            <h3>AI 월 구독</h3>
            <strong>월 {won(MONTHLY_PRICE)}</strong>
            <p>결제 주기마다 AI 200회 + 구독 기간 광고 제거</p>
            <p>
              광고 영구 제거 구매자의 생애 첫 구독 첫 달 {won(FIRST_MONTH_DISCOUNT_PRICE)}. 이후
              갱신·재구독은 {won(MONTHLY_PRICE)}입니다.
            </p>
            <div className="plan-action">
              <button
                disabled={busy || !saas.user || !saas.features.payments || subscribed}
                onClick={() => purchase("subscription")}
              >
                구독 시작 · 첫 달 {won(rights?.firstMonthPrice ?? MONTHLY_PRICE)}
              </button>
            </div>
          </article>
        </div>
        <p>
          AI 질문·노트 생성은 정상 완료 시 합산 1회 사용합니다. 월 구독분을 먼저 사용하고 가입·구매
          잔여분은 보존합니다. 월 구독 잔여분은 다음 결제 주기로 이월되지 않습니다.
        </p>
        <p>
          자동 구독 전환은 없습니다. 구독을 선택하면 매월 자동 결제되며 해지는 결제 기간 말에 적용됩니다.
          작성한 노트와 영구 광고 제거 구매 권리는 유지됩니다.
        </p>
        {subscribed && (
          <p>
            이용 기간: {new Date(subscription.period_end * 1000).toLocaleDateString("ko-KR")}
            까지 ·{" "}
            {subscription.status === "cancelling" ? (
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
            <p>전액 환불 시 해당 구매의 광고 제거와 남은 AI 횟수가 회수됩니다. 노트는 유지됩니다.</p>
            {orders.map((order) => (
              <p key={order.id}>
                {order.product === "ad_free" ? "광고 영구 제거" : "AI 구독"} · {won(order.amount)} ·{" "}
                {order.status}{" "}
                {order.status === "paid" && (
                  <button
                    disabled={busy || !saas.features.payments}
                    onClick={() => {
                      if (confirm("이 결제를 전액 환불하고 해당 이용권을 회수할까요?"))
                        action("/billing/refund", { orderId: order.id });
                    }}
                  >
                    전액 환불
                  </button>
                )}
                {order.status === "pending" && (
                  <button
                    disabled={busy || !saas.features.payments}
                    onClick={() => action("/billing/reconcile", { orderId: order.id })}
                  >
                    결제 결과 확인
                  </button>
                )}
              </p>
            ))}
          </details>
        )}
        {error && (
          <p role="alert" className="service-error">
            {error}
          </p>
        )}
      </div>
    </Dialog>
  );
}
export function PaymentReturn() {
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
      setMessage("결제가 완료되지 않았습니다. 이용권에서 다시 시도할 수 있습니다.");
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
          result.order.status === "paid" ? "결제가 완료됐습니다." : "결제 상태: " + result.order.status,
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
