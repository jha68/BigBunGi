import { downloadJson } from "./download.js";
import { useCallback, useEffect, useRef, useState } from "react";
import { SaaSContext } from "./saas-context.js";
import { AccountDialog } from "./AccountDialogs.jsx";
import Brand from "./Brand.jsx";
import { flushSync } from "react-dom";
import { accountApi, accountStorage, readStored, createServerAI } from "./saas-client.js";
import { createMockStorage, reconcileImportedExam } from "./mock-records.js";
import {
  normalizeState,
  sameState,
  rebaseLearningState,
  unsavedLearningItems,
} from "./learning-state.js";
import { ServiceLinks } from "./ServicePages.jsx";
import "./saas.css";
import {
  guestJournal,
  guestSnapshot,
  guestCandidates,
  guestReviewKey,
  GUEST_REVIEW_STORAGE,
} from "./guest-journal.js";
import { learningDiff } from "../../shared/learning-patch.mjs";
import GuestImport from "./GuestImport.jsx";

const unavailableFeatures = { ai: false, homeAI: false };
function clearAccountSessionStorage(userId) {
  try {
    for (const key of Object.keys(sessionStorage))
      if (key.startsWith(`bigbungi.saas.${userId}.`)) sessionStorage.removeItem(key);
  } catch {
    /* A blocked tab store must not prevent cleanup or cross-tab session updates. */
  }
}

export default function SaaSGate({ children }) {
  const [identity, setIdentity] = useState(null),
    [connection, setConnection] = useState({ status: "checking" }),
    [syncError, setSyncError] = useState(""),
    [status, setStatus] = useState("saved");
  const [rights, setRights] = useState(null);
  const [dialogError, setDialogError] = useState("");
  const [dialogKind, setDialogKind] = useState(null),
    [busy, setBusy] = useState(false);
  const [importReview, setImportReview] = useState(null);
  const leaving = useRef(false);
  const activeAccount = useRef(null),
    pendingConnection = useRef(null),
    timer = useRef(null),
    saving = useRef(null),
    beforeLogout = useRef(null);
  const reset = useCallback(() => {
    if (leaving.current) return;
    pendingConnection.current?.abort();
    clearTimeout(timer.current);
    activeAccount.current = null;
    // Remove account data and unload guards before navigation, even in a dirty old tab.
    flushSync(() => {
      setIdentity(null);
      setRights(null);
      setSyncError("");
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
    const account = activeAccount.current;
    if (!account?.api) return;
    try {
      const session = await account.api("/session");
      if (activeAccount.current !== account) return;
      if (session.user?.id !== account.user?.id) {
        reset();
        return;
      }
      setRights(session.entitlements);
      const features = session.features || unavailableFeatures;
      setIdentity((previous) => previous && { ...previous, features });
    } catch {
      /* Keep the last known balance until the next successful refresh. */
    }
  }, [reset]);

  const activate = useCallback(
    (session, remote, offline = false) => {
      const user = session?.user || null;
      const api = offline ? null : accountApi(user?.id);
      const previousGuest = !user && activeAccount.current?.offline ? activeAccount.current : null;
      const snapshot = user ? remote.state : guestSnapshot();
      const initialState =
        previousGuest?.snapshot ??
        normalizeState(user ? snapshot : { ...snapshot, selected: snapshot.selected || "home" });
      const storage = accountStorage(user?.id);
      const next = {
        user,
        api,
        initialState,
        offline,
        storage,
        examStorage: previousGuest?.examStorage ?? createMockStorage(storage.mock),
        features: session?.features || unavailableFeatures,
        serverAI: api ? createServerAI(api, refresh) : null,
      };
      activeAccount.current = {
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
    },
    [refresh],
  );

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
        if (!signal.aborted)
          setSyncError("비회원 변경 내역을 보관하지 못했습니다. 브라우저 저장 설정을 확인해 주세요.");
      });
      if (signal.aborted) return;
      const previousAccount = localStorage.getItem("bigbungi.saas.account");
      const account = user?.id || "guest";
      localStorage.setItem("bigbungi.saas.account", account);
      if (previousAccount !== account)
        localStorage.setItem("bigbungi.saas.session-event", crypto.randomUUID());
      if (!user) localStorage.removeItem(GUEST_REVIEW_STORAGE);
      const needsReview =
        user &&
        journal &&
        (guestCandidates(journal).length || journal.pending) &&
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
    guestJournal
      .read()
      .catch(() =>
        setSyncError("비회원 변경 내역을 보관하지 못했습니다. 브라우저 저장 설정을 확인해 주세요."),
      );
    setImportReview(null);
    activate(null, null, true);
  }

  useEffect(() => {
    connect();
    const storageChanged = (event) => {
      // Each tab owns its own session storage, including pending note recovery keys.
      if (event.key === "bigbungi.saas.account" && event.newValue === "guest" &&
          event.oldValue === activeAccount.current?.user?.id)
        clearAccountSessionStorage(event.oldValue);
      if (event.key === "bigbungi.saas.session-event" && !activeAccount.current?.offline) reset();
    };
    const accountChanged = () => {
      if (activeAccount.current?.api) reset();
    };
    window.addEventListener("storage", storageChanged);
    window.addEventListener("bigbungi-account-changed", accountChanged);
    const focused = () => {
      if (document.visibilityState === "visible") refresh();
    };
    document.addEventListener("visibilitychange", focused);
    const warning = (event) => {
      const account = activeAccount.current;
      if (!leaving.current && account?.user && !sameState(account.snapshot, account.baseline)) {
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
    const account = activeAccount.current;
    if (!account?.user) return true;
    if (leaving.current) return false;
    if (saving.current) return saving.current;
    if (account.blocked) return false;
    saving.current = (async () => {
      let rebased = false;
      while (!sameState(account.snapshot, account.baseline)) {
        const sent = account.snapshot;
        setStatus("saving");
        try {
          const result = await account.api("/state", "PUT", {
            revision: account.revision,
            state: sent,
          });
          account.revision = result.revision;
          account.baseline = sent;
          setSyncError("");
          setStatus("saved");
        } catch (err) {
          if (err.status === 409 && !rebased && activeAccount.current === account && !leaving.current) {
            try {
              const remote = await account.api("/state");
              if (activeAccount.current !== account || leaving.current) return false;
              const merged = rebaseLearningState(account.baseline, account.snapshot, remote.state);
              if (merged) {
                rebased = true;
                Object.assign(account, {
                  baseline: normalizeState(remote.state),
                  snapshot: merged,
                  revision: remote.revision,
                });
                flushSync(() => setIdentity((previous) => ({ ...previous, initialState: merged })));
                setSyncError("");
                setStatus(sameState(merged, account.baseline) ? "saved" : "pending");
                continue;
              }
            } catch (readError) {
              if (activeAccount.current !== account || leaving.current) return false;
              setSyncError(readError.message);
              account.blocked = true;
              setStatus("error");
              return false;
            }
          }
          account.blocked = true;
          setSyncError(err.message);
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
  const changed = useCallback(
    (state, defaults = {}) => {
      const account = activeAccount.current;
      // A pending edit from the previous screen belongs to its original storage key.
      if (!account || account.storage.practice !== practiceKey) return;
      Object.assign(account.defaults, defaults);
      if (sameState(account.snapshot, state)) return;
      if (!account.user) {
        const edits = learningDiff(account.snapshot, state, account.defaults);
        if (edits.length)
          guestJournal
            .record(edits)
            .catch(() =>
              setSyncError("비회원 변경 내역을 보관하지 못했습니다. 브라우저 저장 공간을 확인해 주세요."),
            );
      }
      account.snapshot = normalizeState(state);
      if (account.user && !account.blocked) {
        setStatus("pending");
        clearTimeout(timer.current);
        timer.current = setTimeout(flush, 500);
      }
    },
    [practiceKey],
  );
  function backup() {
    const account = activeAccount.current;
    downloadJson("bigbungi-account-backup.json", {
      format: "bigbungi.account-backup.v1",
      exportedAt: new Date().toISOString(),
      practice: account.snapshot,
      mockExam: account.examStorage.read(),
      conversations: beforeLogout.current?.snapshot?.() || {},
    });
  }
  function unsavedItems() {
    const account = activeAccount.current;
    if (!account) return [];
    const items = unsavedLearningItems(account.snapshot, account.baseline);
    if (account.examStorage.failed) items.push("모의시험 · 브라우저에 저장하지 못함");
    else if (account.examStorage.read().active) items.push("진행 중인 모의시험 · 이 브라우저에만 저장됨");
    for (const [id, value] of Object.entries(beforeLogout.current?.snapshot?.() || {}))
      if (value.unsaved) items.push(`${id} · AI 대화`);
    return items;
  }
  async function finishExit(account, deleted = false) {
    const userId = account.user.id;
    leaving.current = true;
    pendingConnection.current?.abort();
    clearTimeout(timer.current);
    beforeLogout.current?.discard?.();
    activeAccount.current = null;
    flushSync(() => {
      setIdentity(null);
      setRights(null);
    });
    try {
      localStorage.removeItem(account.storage.practice);
      localStorage.removeItem(account.storage.mock);
      if (readStored(GUEST_REVIEW_STORAGE).userId === userId)
        localStorage.removeItem(GUEST_REVIEW_STORAGE);
      // Set guest before broadcasting. Otherwise a sibling reconnect can initiate
      // a second session reset while the newly logged-out page is loading.
      if (localStorage.getItem("bigbungi.saas.account") === userId)
        localStorage.setItem("bigbungi.saas.account", "guest");
      if (readStored("bigbungi.saas.conversation-event").account === userId)
        localStorage.removeItem("bigbungi.saas.conversation-event");
    } catch {
      /* Browser storage can be blocked independently of the server session. */
    }
    clearAccountSessionStorage(userId);
    if (deleted) {
      let deadline;
      try {
        await Promise.race([
          guestJournal.forgetAccount(userId),
          new Promise((resolve) => { deadline = setTimeout(resolve, 2000); }),
        ]);
      } catch {
        /* The server deletion succeeded even if IndexedDB is unavailable. */
      } finally {
        clearTimeout(deadline);
      }
    }
    try {
      localStorage.setItem("bigbungi.saas.session-event", crypto.randomUUID());
    } catch {
      /* The server session has already ended, including with blocked storage. */
    }
    location.assign(deleted ? "/account/deleted" : "/");
  }
  async function logout(discard = false) {
    if (busy) return;
    setBusy(true);
    try {
      if (!discard) {
        const { examStorage } = activeAccount.current;
        if (examStorage.failed || examStorage.read().active) {
          setDialogKind("unsaved");
          return;
        }
        let deadline;
        // A stalled save must not hide the explicit backup/discard exit path.
        const saved = await Promise.race([
          (async () =>
            (!beforeLogout.current || (await beforeLogout.current.flush())) && (await flush()))(),
          new Promise((resolve) => {
            deadline = setTimeout(() => resolve(false), 5000);
          }),
        ]).finally(() => clearTimeout(deadline));
        if (!saved) {
          setDialogKind("unsaved");
          return;
        }
      }
      const account = activeAccount.current;
      await account.api("/logout", "POST", {});
      await finishExit(account);
    } catch (err) {
      setDialogError("로그아웃 완료를 확인하지 못했습니다. " + err.message);
      setDialogKind("unsaved");
    } finally {
      if (!leaving.current) setBusy(false);
    }
  }
  async function removeAccount(confirmation) {
    if (busy) return;
    setBusy(true);
    setDialogError("");
    try {
      const account = activeAccount.current;
      await account.api("/account", "DELETE", { confirmation });
      await finishExit(account, true);
    } catch (err) {
      setDialogError(err.message);
    } finally {
      if (!leaving.current) setBusy(false);
    }
  }
  async function finishImport(batch) {
    const account = activeAccount.current;
    const remote = await account.api("/state");
    const restored = normalizeState(remote.state || {});
    if (batch) {
      const cached = reconcileImportedExam(
        readStored(account.storage.mock),
        restored.mockExam,
        batch.entries,
      );
      localStorage.setItem(account.storage.mock, JSON.stringify(cached));
    }
    localStorage.setItem(
      GUEST_REVIEW_STORAGE,
      guestReviewKey(await guestJournal.read(), account.user.id),
    );
    Object.assign(account, { snapshot: restored, baseline: restored, revision: remote.revision });
    setIdentity((previous) => ({ ...previous, initialState: restored }));
    setImportReview(null);
  }
  async function restoreServerState() {
    const account = activeAccount.current;
    if (!account?.user || busy) return;
    setBusy(true);
    clearTimeout(timer.current);
    try {
      await saving.current;
      const remote = await account.api("/state");
      if (activeAccount.current !== account) return;
      const state = normalizeState(remote.state);
      Object.assign(account, {
        baseline: state,
        snapshot: state,
        revision: remote.revision,
        blocked: false,
      });
      if (location.hash !== "#mock-exam") history.replaceState(null, "", "#" + state.selected);
      setIdentity((previous) => ({
        ...previous,
        initialState: state,
        restoreVersion: (previous.restoreVersion || 0) + 1,
      }));
      setStatus("saved");
      setSyncError("");
      setDialogError("");
      setDialogKind(null);
    } catch (err) {
      if (activeAccount.current === account) setDialogError(err.message);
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
          <p role="status">
            {connection.status === "slow"
              ? "계정 서버 응답이 늦어지고 있습니다."
              : "계정과 학습 기록 확인 중…"}
          </p>
        )}
        {(connection.status === "failed" || connection.status === "slow") && (
          <div className="service-actions">
            <button onClick={connect}>다시 연결</button>
            <button className="service-primary" onClick={continueAsGuest}>
              비회원으로 계속하기
            </button>
          </div>
        )}
        <ServiceLinks />
      </main>
    );
  const controls = {
    user: identity.user,
    registerBeforeLogout,
    status,
    error: syncError,
    logout,
    backup,
    retry: () => {
      if (status === "conflict") {
        setDialogKind("conflict");
        return;
      }
      activeAccount.current.blocked = false;
      flush();
    },
  };
  const value = {
    ...identity,
    rights,
    refresh,
    connection,
    connect,
    logout,
    busy,
    openAccount: () => setDialogKind("account"),
    status,
    error: syncError,
  };
  return (
    <SaaSContext.Provider value={value}>
      {importReview ? (
        <GuestImport
          user={identity.user}
          api={identity.api}
          review={importReview}
          onComplete={finishImport}
          onSkip={finishImport}
        />
      ) : (
        children(identity.initialState, changed, controls, identity)
      )}
      {dialogKind && (
        <AccountDialog
          key={dialogKind}
          kind={dialogKind}
          user={identity.user}
          busy={busy}
          error={dialogError || (dialogKind !== "account" && syncError)}
          unsaved={unsavedItems()}
          onClose={() => {
            setDialogError("");
            setDialogKind(null);
          }}
          onBackup={backup}
          onReload={restoreServerState}
          onLogout={() => logout(true)}
          onDelete={removeAccount}
        />
      )}
    </SaaSContext.Provider>
  );
}
