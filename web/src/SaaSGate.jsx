import React, {
  createContext,
  useContext,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import { ChevronRight, CircleUserRound, LogIn, LogOut, Settings, Ticket, X } from "lucide-react";
import Brand from "./Brand.jsx";
import Dialog from "./Dialog.jsx";
import { flushSync } from "react-dom";
import {
  accountApi,
  accountStorage,
  readStored,
  createServerAI,
} from "./saas-client.js";
import { createMockStorage } from "./mock-records.js";
import { normalizeState, sameState, rebaseLearningState } from "./learning-state.js";
import { LoginLink, ServiceLink, ServiceLinks } from "./ServicePages.jsx";
import "./saas.css";
import { guestJournal, guestSnapshot, guestCandidates, guestReviewKey, GUEST_REVIEW_STORAGE } from "./guest-journal.js";
import { learningDiff } from "../../shared/learning-patch.mjs";
import GuestImport from "./GuestImport.jsx";

const Context = createContext(null);
const unavailableFeatures = { ai: false, payments: false };
export const useSaaS = () => useContext(Context);
export default function SaaSGate({ children }) {
  const [identity, setIdentity] = useState(null),
    [connection, setConnection] = useState({ status: "checking" }),
    [error, setError] = useState(""),
    [status, setStatus] = useState("saved");
  const [plans, setPlans] = useState(false),
    [rights, setRights] = useState(null);
  const [dialogKind, setDialogKind] = useState(null), [busy, setBusy] = useState(false);
  const [importReview, setImportReview] = useState(null);
  const leaving = useRef(false);
  const current = useRef(null),
    pendingConnection = useRef(null),
    timer = useRef(null),
    saving = useRef(null),
    beforeLogout = useRef(null);
  const reset = useCallback(() => {
    pendingConnection.current?.abort();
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
  const registerBeforeLogout = useCallback((handler, options = {}) => {
    const registration = { flush: handler, ...options };
    beforeLogout.current = registration;
    return () => {
      if (beforeLogout.current === registration) beforeLogout.current = null;
    };
  }, []);
  const refresh = useCallback(async () => {
    const c = current.current;
    if (!c?.api) return;
    try {
      const session = await c.api("/session");
      if (current.current !== c) return;
      if (session.user?.id !== c.user?.id) {
        reset();
        return;
      }
      setRights(session.entitlements);
      const features = session.features || unavailableFeatures;
      setIdentity((previous) => previous && ({ ...previous, features, testMode: session.testMode }));
    } catch {
      /* Keep the last known balance until the next successful refresh. */
    }
  }, [reset]);

  const activate = useCallback((session, remote, offline = false) => {
    const user = session?.user || null;
    const api = offline ? null : accountApi(user?.id);
    const previousGuest = !user && current.current?.offline ? current.current : null;
    const snapshot = user ? remote.state : guestSnapshot();
    const initialState = previousGuest?.snapshot ?? normalizeState(
      user ? snapshot : { ...snapshot, selected: snapshot.selected || "home" },
    );
    const storage = accountStorage(user?.id);
    const next = {
      user, api, initialState, offline, storage,
      examStorage: previousGuest?.examStorage ?? createMockStorage(storage.mock),
      testMode: session?.testMode,
      features: session?.features || unavailableFeatures,
      serverAI: api ? createServerAI(api, refresh) : null,
    };
    current.current = {
      ...next,
      snapshot: initialState,
      baseline: initialState,
      revision: remote?.revision ?? 0,
      blocked: false,
      defaults: previousGuest?.defaults || {},
    };
    setRights(session?.entitlements ?? null);
    setIdentity(next);
    setConnection({ status: "ready" });
  }, [refresh]);

  const connect = useCallback(async () => {
    pendingConnection.current?.abort();
    const controller = new AbortController();
    pendingConnection.current = controller;
    const { signal } = controller;
    setConnection({ status: "checking" });
    const slowTimer = setTimeout(() => {
      if (!signal.aborted) setConnection({ status: "slow" });
    }, 4000);
    try {
      const session = await accountApi()("/session", "GET", undefined, { signal });
      const user = session.user;
      const remote = user ? await accountApi(user.id)("/state", "GET", undefined, { signal }) : null;
      if (signal.aborted) return;
      const journal = await guestJournal.read().catch(() => {
        if (!signal.aborted) setError("비회원 변경 내역을 보관하지 못했습니다. 브라우저 저장 설정을 확인해 주세요.");
      });
      if (signal.aborted) return;
      const previousAccount = localStorage.getItem("bigbungi.saas.account");
      const account = user?.id || "guest";
      localStorage.setItem("bigbungi.saas.account", account);
      if (previousAccount !== account)
        localStorage.setItem(
          "bigbungi.saas.session-event",
          crypto.randomUUID(),
        );
      if (!user) localStorage.removeItem(GUEST_REVIEW_STORAGE);
      const needsReview = user && journal && (guestCandidates(journal).length || journal.pending) &&
        localStorage.getItem(GUEST_REVIEW_STORAGE) !== guestReviewKey(journal, user.id);
      setImportReview(needsReview ? { journal, remote } : null);
      activate(session, remote);
    } catch (err) {
      if (!signal.aborted) setConnection({ status: "failed", error: err.message });
    } finally {
      clearTimeout(slowTimer);
      if (pendingConnection.current === controller) pendingConnection.current = null;
    }
  }, [activate]);

  function continueAsGuest() {
    pendingConnection.current?.abort();
    guestJournal.read().catch(() => setError("비회원 변경 내역을 보관하지 못했습니다. 브라우저 저장 설정을 확인해 주세요."));
    setImportReview(null);
    activate(null, null, true);
  }

  useEffect(() => {
    connect();
    const storageChanged = (event) => {
      if (event.key === "bigbungi.saas.session-event" && !current.current?.offline) reset();
    };
    const accountChanged = () => {
      if (current.current?.api) reset();
    };
    window.addEventListener("storage", storageChanged);
    window.addEventListener("bigbungi-account-changed", accountChanged);
    const focused = () => {
      if (document.visibilityState === "visible") refresh();
    };
    document.addEventListener("visibilitychange", focused);
    const warning = (event) => {
      const c = current.current;
      if (!leaving.current && c?.user && !sameState(c.snapshot, c.baseline)) {
        event.preventDefault();
        event.returnValue = "";
      }
    };
    window.addEventListener("beforeunload", warning);
    return () => {
      pendingConnection.current?.abort();
      clearTimeout(timer.current);
      window.removeEventListener("storage", storageChanged);
      window.removeEventListener("bigbungi-account-changed", accountChanged);
      window.removeEventListener("beforeunload", warning);
      document.removeEventListener("visibilitychange", focused);
    };
  }, [connect, refresh, reset]);
  async function flush() {
    const c = current.current;
    if (!c?.user) return true;
    if (leaving.current) return false;
    if (saving.current) return saving.current;
    if (c.blocked) return false;
    saving.current = (async () => {
      let rebased = false;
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
          if (err.status === 409 && !rebased && current.current === c && !leaving.current) {
            try {
              const remote = await c.api("/state");
              if (current.current !== c || leaving.current) return false;
              const merged = rebaseLearningState(c.baseline, c.snapshot, remote.state);
              if (merged) {
                rebased = true;
                Object.assign(c, { baseline: normalizeState(remote.state), snapshot: merged, revision: remote.revision });
                flushSync(() => setIdentity(previous => ({ ...previous, initialState: merged })));
                setError("");
                setStatus(sameState(merged, c.baseline) ? "saved" : "pending");
                continue;
              }
            } catch (readError) {
              if (current.current !== c || leaving.current) return false;
              setError(readError.message);
              c.blocked = true;
              setStatus("error");
              return false;
            }
          }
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
  const practiceKey = identity?.storage.practice;
  const changed = useCallback((state, defaults = {}) => {
    const c = current.current;
    // A pending edit from the previous screen belongs to its original storage key.
    if (!c || c.storage.practice !== practiceKey) return;
    Object.assign(c.defaults, defaults);
    if (sameState(c.snapshot, state)) return;
    if (!c.user) {
      const edits = learningDiff(c.snapshot, state, c.defaults);
      if (edits.length) guestJournal.record(edits).catch(() => setError("비회원 변경 내역을 보관하지 못했습니다. 브라우저 저장 공간을 확인해 주세요."));
    }
    c.snapshot = normalizeState(state);
    if (c.user && !c.blocked) {
      setStatus("pending");
      clearTimeout(timer.current);
      timer.current = setTimeout(flush, 500);
    }
  }, [practiceKey]);
  function backup() {
    const c = current.current;
    const url = URL.createObjectURL(new Blob([JSON.stringify({
      format: "bigbungi.account-backup.v1", exportedAt: new Date().toISOString(),
      practice: c.snapshot, mockExam: c.examStorage.read(),
      conversations: beforeLogout.current?.snapshot?.() || {},
    }, null, 2)], { type: "application/json" }));
    const link = document.createElement("a");
    link.href = url; link.download = "bigbungi-account-backup.json"; link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  function unsavedItems() {
    const c = current.current;
    if (!c) return [];
    const items = [];
    for (const [field, label] of Object.entries({ drafts: "코드", answers: "답안", notes: "노트", highlights: "강조", progress: "학습 결과" })) {
      for (const id of new Set([...Object.keys(c.snapshot[field] || {}), ...Object.keys(c.baseline[field] || {})])) {
        if (!sameState({ [field]: { [id]: c.snapshot[field]?.[id] } }, { [field]: { [id]: c.baseline[field]?.[id] } }))
          items.push(`${id} · ${label}`);
      }
    }
    if (!sameState({ mockExam: c.snapshot.mockExam }, { mockExam: c.baseline.mockExam })) items.push("모의시험 결과·재풀이 표시");
    if (c.examStorage.failed) items.push("모의시험 · 브라우저에 저장하지 못함");
    else if (c.examStorage.read().active) items.push("진행 중인 모의시험 · 이 브라우저에만 저장됨");
    for (const [id, value] of Object.entries(beforeLogout.current?.snapshot?.() || {}))
      if (value.unsaved) items.push(`${id} · AI 대화`);
    return items;
  }
  function finishExit(destination = "/") {
    const c = current.current;
    leaving.current = true;
    clearTimeout(timer.current);
    beforeLogout.current?.discard?.();
    try {
      localStorage.removeItem(c.storage.practice);
      localStorage.removeItem(c.storage.mock);
      localStorage.removeItem(GUEST_REVIEW_STORAGE);
      for (const key of Object.keys(sessionStorage))
        if (key.startsWith(`bigbungi.saas.${c.user.id}.`)) sessionStorage.removeItem(key);
      localStorage.setItem("bigbungi.saas.session-event", crypto.randomUUID());
    } catch { /* The server session has already ended, including with blocked storage. */ }
    current.current = null;
    flushSync(() => { setIdentity(null); setRights(null); });
    location.assign(destination);
  }
  async function logout(discard = false) {
    if (busy) return;
    setBusy(true);
    try {
      if (!discard) {
        const { examStorage } = current.current;
        if (examStorage.failed || examStorage.read().active) {
          setDialogKind("unsaved");
          return;
        }
        let deadline;
        // A stalled save must not hide the explicit backup/discard exit path.
        const saved = await Promise.race([
          (async () => (!beforeLogout.current || await beforeLogout.current.flush()) && await flush())(),
          new Promise(resolve => { deadline = setTimeout(() => resolve(false), 5000); }),
        ]).finally(() => clearTimeout(deadline));
        if (!saved) {
          setDialogKind("unsaved");
          return;
        }
      }
      const c = current.current;
      await c.api("/logout", "POST", {});
      finishExit();
    } catch (err) {
      setError("로그아웃 완료를 확인하지 못했습니다. " + err.message);
      setDialogKind("unsaved");
    } finally {
      if (!leaving.current) setBusy(false);
    }
  }
  async function removeAccount(confirmation) {
    if (busy) return;
    setBusy(true); setError("");
    try {
      await current.current.api("/account", "DELETE", { confirmation });
      finishExit("/account/deleted");
    } catch (err) { setError(err.message); }
    finally { if (!leaving.current) setBusy(false); }
  }
  async function finishImport(batch) {
    const c = current.current;
    const remote = await c.api("/state");
    const restored = normalizeState(remote.state || {});
    if (batch) {
      // An explicit import wins over older cached attempts, regardless of the
      // device clock. Keep the active exam and unrelated cached rounds intact.
      const cached = readStored(c.storage.mock);
      cached.completed ||= {}; cached.retryMarks ||= {}; cached.retryMarkTimes ||= {};
      for (const { path } of batch.entries) {
        if (path[0] !== "mockExam") continue;
        if (["completed", "retries"].includes(path[1])) {
          if (restored.mockExam.completed[path[2]]) cached.completed[path[2]] = restored.mockExam.completed[path[2]];
          else delete cached.completed[path[2]];
        } else {
          cached.retryMarks[path[2]] = restored.mockExam.retryMarks[path[2]] || [];
          cached.retryMarkTimes[path[2]] = restored.mockExam.retryMarkTimes[path[2]] || 0;
        }
      }
      localStorage.setItem(c.storage.mock, JSON.stringify(cached));
    }
    localStorage.setItem(GUEST_REVIEW_STORAGE, guestReviewKey(await guestJournal.read(), c.user.id));
    Object.assign(c, { snapshot: restored, baseline: restored, revision: remote.revision });
    setIdentity(previous => ({ ...previous, initialState: restored }));
    setImportReview(null);
  }
  async function restoreServerState() {
    const account = current.current;
    if (!account?.user || busy) return;
    setBusy(true);
    clearTimeout(timer.current);
    try {
      await saving.current;
      const remote = await account.api("/state");
      if (current.current !== account) return;
      const state = normalizeState(remote.state);
      Object.assign(account, { baseline: state, snapshot: state, revision: remote.revision, blocked: false });
      if (location.hash !== "#mock-exam")
        history.replaceState(null, "", "#" + state.selected);
      setIdentity(previous => ({ ...previous, initialState: state, restoreVersion: (previous.restoreVersion || 0) + 1 }));
      setStatus("saved");
      setError("");
      setDialogKind(null);
    } catch (err) {
      if (current.current === account) setError(err.message);
    } finally {
      setBusy(false);
    }
  }
  if (!identity)
    return (
      <main className="saas-loading">
        <Brand />
        <h1>빅분기 연습실</h1>
        {connection.status === "failed" ? (
          <p role="alert">{connection.error}</p>
        ) : (
          <p role="status">{connection.status === "slow"
            ? "계정 서버 응답이 늦어지고 있습니다." : "계정과 학습 기록 확인 중…"}</p>
        )}
        {(connection.status === "failed" || connection.status === "slow") && (
          <div className="service-actions">
            <button onClick={connect}>다시 연결</button>
            <button className="service-primary" onClick={continueAsGuest}>비회원으로 계속하기</button>
          </div>
        )}
        <ServiceLinks />
      </main>
    );
  const controls = {
    user: identity.user,
    registerBeforeLogout,
    status,
    error,
    logout,
    backup,
    retry: () => {
      if (status === "conflict") { setDialogKind("conflict"); return; }
      current.current.blocked = false;
      flush();
    },
  };
  const value = {
    ...identity,
    rights,
    refresh,
    connection,
    connect,
    openPlans: () => setPlans(true),
    logout,
    busy,
    openAccount: () => { setError(""); setDialogKind("account"); },
    status,
    error,
  };
  return (
    <Context.Provider value={value}>
      {importReview ? <GuestImport user={identity.user} api={identity.api} review={importReview}
        onComplete={finishImport} onSkip={finishImport} /> : children(identity.initialState, changed, controls, identity)}
      {plans && <Plans onClose={() => setPlans(false)} />}
      {dialogKind && <AccountDialog key={dialogKind} kind={dialogKind} user={identity.user} busy={busy} error={error}
        unsaved={unsavedItems()}
        onClose={() => setDialogKind(null)} onBackup={backup} onReload={restoreServerState}
        onLogout={() => logout(true)} onDelete={removeAccount} />}
      {!identity.offline && <PaymentReturn />}
    </Context.Provider>
  );
}

function AccountDialog({ kind, user, busy, error, unsaved, onClose, onBackup, onReload, onLogout, onDelete }) {
  const [email, setEmail] = useState("");
  return <Dialog className="account-dialog" aria-labelledby="account-dialog-title" onDismiss={busy ? undefined : onClose}>
    <header className="dialog-heading">
      <h2 id="account-dialog-title">{kind === "account" ? "계정 관리·탈퇴" : kind === "conflict" ? "저장된 기록이 서로 다릅니다" : "저장하지 못한 기록이 있습니다"}</h2>
      <button type="button" className="dialog-close" aria-label="닫기" disabled={busy} onClick={onClose}><X size={19} /></button>
    </header>
    <div className="dialog-body">
      {kind === "account" ? <>
        <p>현재 계정: <strong>{user.email}</strong></p>
        <p>탈퇴하면 코드·답안·노트·학습 결과·AI 대화와 응답·가입 사용권이 삭제되고, 모든 기기의 로그인이 종료됩니다. 이 작업은 되돌릴 수 없습니다.</p>
        <p>비회원 기록은 유지됩니다. 결제 요청·구독 기록이 있다면 <ServiceLink href="/support">문의하기</ServiceLink>를 통해 처리합니다.</p>
        <p><ServiceLink href="/privacy">삭제 범위와 복구용 사본 보관 안내</ServiceLink></p>
        <p>백업 범위: 현재 학습 기록·진행 중인 모의시험·이 화면에서 불러온 AI 대화.</p>
        <button disabled={busy} onClick={onBackup}>현재 기록 백업</button>
        <form className="service-form" onSubmit={event => { event.preventDefault(); onDelete(email); }}>
          <label>탈퇴하려면 현재 계정의 이메일을 입력하세요<input type="email" autoComplete="off" value={email} onChange={e => setEmail(e.target.value)} required disabled={busy} /></label>
          <button className="account-danger" disabled={busy || email !== user.email}>{busy ? "처리 중…" : "계정과 학습 기록 삭제"}</button>
        </form>
      </> : <>
        <p>{kind === "conflict" ? "다른 탭이나 기기에서 서버 기록이 바뀌었습니다. 먼저 현재 내용을 백업할 수 있습니다. 서버 기록을 불러오면 이 화면에서 저장하지 못한 변경 내용은 교체됩니다." : "일부 변경 내용의 서버 저장을 확인하지 못했거나, 진행 중인 모의시험이 이 브라우저에 남아 있습니다. 로그아웃하면 이 브라우저의 계정 기록이 제거됩니다. 먼저 백업하거나 닫기를 눌러 학습을 계속할 수 있습니다."}</p>
        {unsaved.length > 0 && <details open className="account-unsaved"><summary>서버에 저장되지 않은 항목 {unsaved.length}개</summary><ul>{unsaved.map(item => <li key={item}>{item}</li>)}</ul></details>}
        <p>백업 파일에는 현재 학습 기록·진행 중인 모의시험과 이 화면에서 불러온 AI 대화가 포함됩니다. 연결 설정의 API 키는 포함하지 않습니다.</p>
        <div className="service-actions"><button onClick={onBackup} disabled={busy}>현재 기록 백업</button>
          {kind === "conflict" && <button onClick={onReload} disabled={busy}>미저장 변경을 버리고 서버 기록 불러오기</button>}
          <button className="account-danger" onClick={onLogout} disabled={busy}>{busy ? "로그아웃 중…" : "미저장 변경을 버리고 로그아웃"}</button>
        </div>
      </>}
      {error && <p className="service-error" role="alert">{error}</p>}
      <div className="service-actions"><ServiceLink href="/support">문의하기</ServiceLink></div>
    </div>
  </Dialog>;
}

export function SaaSProfile({ solved, total, practiceSaveFailed }) {
  const saas = useSaaS();
  const [open, setOpen] = useState(false);
  const status = saas.user ? {
    saved: "서버 저장됨", saving: "저장 중…", pending: "저장 대기", error: "저장 실패", conflict: "기록 충돌",
  }[saas.status] : practiceSaveFailed ? "브라우저 저장 실패" : "이 브라우저에 저장";
  const connecting = ["checking", "slow"].includes(saas.connection.status);
  function openAction(action) {
    setOpen(false);
    action();
  }
  return (
    <>
      <button type="button" className="sidebar-profile-button" aria-haspopup="dialog" aria-expanded={open}
        onClick={() => setOpen(true)}>
        <CircleUserRound size={24} aria-hidden="true" />
        내 프로필
        <ChevronRight size={16} aria-hidden="true" />
      </button>
      {open && (
        <Dialog className="profile-dialog" aria-labelledby="profile-title" onDismiss={() => setOpen(false)}>
          <header className="dialog-heading">
            <h2 id="profile-title">내 프로필</h2>
            <button className="dialog-close" aria-label="프로필 닫기" onClick={() => setOpen(false)}><X size={18} /></button>
          </header>
          <div className="dialog-body saas-account">
            <div className="profile-identity">
              <CircleUserRound size={36} strokeWidth={1.5} aria-hidden="true" />
              <div>
                <strong>{saas.user?.name || saas.user?.email || "비회원 무료 학습"}</strong>
                <span role="status">{status}</span>
              </div>
            </div>
            <dl className="profile-stats">
              <div>
                <dt>완료한 문제</dt>
                <dd>{solved}<small> / {total}</small></dd>
                <progress className="study-progress-bar" aria-label="완료한 문제" value={solved} max={total || 1} />
              </div>
              {saas.user && <div><dt>남은 AI 횟수</dt><dd>{saas.rights?.total ?? 0}<small>회</small></dd></div>}
            </dl>
            <div className="profile-actions">
              {saas.offline ? (
                <button onClick={saas.connect} disabled={connecting}>{connecting ? "계정 연결 중…" : "다시 연결"}</button>
              ) : (
                <>
                  {!saas.user && <LoginLink className="account-login"><LogIn size={17} /> Google 로그인</LoginLink>}
                  <button onClick={() => openAction(saas.openPlans)}><Ticket size={17} /> 이용권</button>
                  {saas.user && <>
                    <button onClick={() => openAction(saas.openAccount)}><Settings size={17} /> 계정 관리</button>
                    <button disabled={saas.busy} onClick={() => openAction(saas.logout)}><LogOut size={17} /> 로그아웃</button>
                  </>}
                </>
              )}
            </div>
            {saas.offline && (saas.connection.error || saas.error) &&
              <p className="service-error" role="alert">{saas.connection.error || saas.error}</p>}
          </div>
        </Dialog>
      )}
    </>
  );
}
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
function Plans({ onClose }) {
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
  const r = saas.rights;
  return (
    <Dialog className="saas-plans" onDismiss={onClose} aria-labelledby="plans-title">
      <header className="dialog-heading">
        <h2 id="plans-title">학습은 무료, AI는 필요할 때</h2>
        <button className="dialog-close" onClick={onClose} aria-label="이용권 닫기"><X size={19} /></button>
      </header>
      <div className="dialog-body">
        <p>
          비회원도 50문제·모의시험 11회차·Python 실행·채점·수동 노트를 무료로
          이용합니다.
        </p>
        {!saas.features.payments ? (
          <p className="saas-test">결제 서비스는 준비 중입니다. 무료 학습과 계정 저장을 이용할 수 있습니다.</p>
        ) : saas.testMode && <p className="saas-test">테스트 결제 환경입니다.</p>}
        {!saas.features.ai && <p className="saas-test">{saas.features.homeAI
          ? "가입 시 받은 AI 10회는 홈의 전체 학습 AI에서 사용할 수 있습니다."
          : "AI 서비스는 준비 중입니다. 가입 시 받은 AI 10회는 보관되며, 서비스 연결 후 사용할 수 있습니다."}</p>}
        {saas.user ? (
          <p>
            AI 잔여: 월 구독 {r?.monthly || 0}회 + 가입·구매 {r?.permanent || 0}회
          </p>
        ) : (
          <p>
            <LoginLink>Google로 가입하고 AI 10회 받기</LoginLink> · 계정당
            한 번
          </p>
        )}
        <div className="saas-products">
          <article>
            <h3>광고 영구 제거</h3>
            <strong>4,900원 · 한 번</strong>
            <p>계정 광고 영구 제거 + AI 30회 추가</p>
            <div className="plan-action"><button
              disabled={busy || !saas.user || !saas.features.payments || r?.permanentAdFree}
              onClick={() => purchase("ad_free")}
            >
              {r?.permanentAdFree ? "보유 중" : "일회 구매"}
            </button></div>
          </article>
          <article>
            <h3>AI 월 구독</h3>
            <strong>월 6,900원</strong>
            <p>결제 주기마다 AI 200회 + 구독 기간 광고 제거</p>
            <p>
              광고 영구 제거 구매자의 생애 첫 구독 첫 달 4,900원. 이후
              갱신·재구독은 6,900원입니다.
            </p>
            <div className="plan-action"><button
              disabled={
                busy ||
                !saas.user ||
                !saas.features.payments ||
                r?.subscription?.period_end > Date.now() / 1000
              }
              onClick={() => purchase("subscription")}
            >
              구독 시작 · 첫 달 {(r?.firstMonthPrice || 6900).toLocaleString()}원
            </button></div>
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
        {error && <p role="alert" className="service-error">{error}</p>}
      </div>
    </Dialog>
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
