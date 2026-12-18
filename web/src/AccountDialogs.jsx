import { useState } from "react";
import { ChevronRight, CircleUserRound, LogIn, LogOut, Settings, X } from "lucide-react";
import Dialog from "./Dialog.jsx";
import { AITransferSettings } from "./AITransfer.jsx";
import { LoginLink, ServiceLink } from "./ServicePages.jsx";
import { AI_BETA_POLICY } from "./ai-quota.js";
import { useSaaS } from "./saas-context.js";

export function AccountDialog({
  kind,
  user,
  busy,
  error,
  unsaved,
  onClose,
  onBackup,
  onReload,
  onLogout,
  onDelete,
}) {
  const [email, setEmail] = useState("");
  return (
    <Dialog
      className="account-dialog"
      aria-labelledby="account-dialog-title"
      onDismiss={busy ? undefined : onClose}
    >
      <header className="dialog-heading">
        <h2 id="account-dialog-title">
          {kind === "account"
            ? "계정 관리·탈퇴"
            : kind === "conflict"
              ? "저장된 기록이 서로 다릅니다"
              : "저장하지 못한 기록이 있습니다"}
        </h2>
        <button
          type="button"
          className="dialog-close"
          aria-label="닫기"
          disabled={busy}
          onClick={onClose}
        >
          <X size={19} />
        </button>
      </header>
      <div className="dialog-body">
        {kind === "account" ? (
          <>
            <p>
              현재 계정: <strong>{user.email}</strong>
            </p>
            <AITransferSettings />
            <p>
              탈퇴하면 코드·답안·노트·학습 결과·AI 대화와 응답이 삭제되고, 모든 기기의
              로그인이 종료됩니다. 이 작업은 되돌릴 수 없습니다.
            </p>
            <p>
              같은 Google 계정으로 30일 안에 다시 가입하면 이전 AI 사용 횟수가 이어집니다.
              비회원 학습 기록은 이 브라우저에 남습니다.
            </p>
            <p>
              <ServiceLink href="/privacy">삭제 범위와 복구용 사본 보관 안내</ServiceLink>
            </p>
            <p>백업 범위: 현재 학습 기록·진행 중인 모의시험·이 화면에서 불러온 AI 대화.</p>
            <button disabled={busy} onClick={onBackup}>
              현재 기록 백업
            </button>
            <form
              className="service-form"
              onSubmit={(event) => {
                event.preventDefault();
                onDelete(email);
              }}
            >
              <label>
                탈퇴하려면 현재 계정의 이메일을 입력하세요
                <input
                  type="email"
                  autoComplete="off"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  required
                  disabled={busy}
                />
              </label>
              <button className="account-danger" disabled={busy || email !== user.email}>
                {busy ? "처리 중…" : "계정과 학습 기록 삭제"}
              </button>
            </form>
          </>
        ) : (
          <>
            <p>
              {kind === "conflict"
                ? "다른 탭이나 기기에서 서버 기록이 바뀌었습니다. 먼저 현재 내용을 백업할 수 있습니다. 서버 기록을 불러오면 이 화면에서 저장하지 못한 변경 내용은 교체됩니다."
                : "일부 변경 내용의 서버 저장을 확인하지 못했거나, 진행 중인 모의시험이 이 브라우저에 남아 있습니다. 로그아웃하면 이 브라우저의 계정 기록이 제거됩니다. 먼저 백업하거나 닫기를 눌러 학습을 계속할 수 있습니다."}
            </p>
            {unsaved.length > 0 && (
              <details open className="account-unsaved">
                <summary>서버에 저장되지 않은 항목 {unsaved.length}개</summary>
                <ul>
                  {unsaved.map((item) => (
                    <li key={item}>{item}</li>
                  ))}
                </ul>
              </details>
            )}
            <p>
              백업 파일에는 현재 학습 기록·진행 중인 모의시험과 이 화면에서 불러온 AI 대화가 포함됩니다.
              백업한 파일은 안전한 곳에 보관하세요.
            </p>
            <div className="service-actions">
              <button onClick={onBackup} disabled={busy}>
                현재 기록 백업
              </button>
              {kind === "conflict" && (
                <button onClick={onReload} disabled={busy}>
                  미저장 변경을 버리고 서버 기록 불러오기
                </button>
              )}
              <button className="account-danger" onClick={onLogout} disabled={busy}>
                {busy ? "로그아웃 중…" : "미저장 변경을 버리고 로그아웃"}
              </button>
            </div>
          </>
        )}
        {error && (
          <p className="service-error" role="alert">
            {error}
          </p>
        )}
        <div className="service-actions">
          <ServiceLink href="/support">문의하기</ServiceLink>
        </div>
      </div>
    </Dialog>
  );
}

export function SaaSProfile({ solved, total, practiceSaveFailed }) {
  const saas = useSaaS();
  const [open, setOpen] = useState(false);
  const status = saas.user
    ? {
        saved: "서버 저장됨",
        saving: "저장 중…",
        pending: "저장 대기",
        error: "저장 실패",
        conflict: "기록 충돌",
      }[saas.status]
    : practiceSaveFailed
      ? "브라우저 저장 실패"
      : "이 브라우저에 저장";
  const connecting = ["checking", "slow"].includes(saas.connection.status);
  function openAction(action) {
    setOpen(false);
    action();
  }
  return (
    <>
      <button
        type="button"
        className="sidebar-profile-button"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen(true)}
      >
        <CircleUserRound size={24} aria-hidden="true" />
        내 프로필
        <ChevronRight size={16} aria-hidden="true" />
      </button>
      {open && (
        <Dialog
          className="profile-dialog"
          aria-labelledby="profile-title"
          onDismiss={() => setOpen(false)}
        >
          <header className="dialog-heading">
            <h2 id="profile-title">내 프로필</h2>
            <button className="dialog-close" aria-label="프로필 닫기" onClick={() => setOpen(false)}>
              <X size={18} />
            </button>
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
                <dd>
                  {solved}
                  <small> / {total}</small>
                </dd>
                <progress
                  className="study-progress-bar"
                  aria-label="완료한 문제"
                  value={solved}
                  max={total || 1}
                />
              </div>
              {saas.user && (
                <div>
                  <dt>남은 AI 횟수</dt>
                  <dd>
                    {saas.rights?.total ?? "–"}
                    <small>회</small>
                  </dd>
                </div>
              )}
            </dl>
            <p className="profile-ai-policy">{AI_BETA_POLICY}</p>
            <div className="profile-actions">
              {saas.offline ? (
                <button onClick={saas.connect} disabled={connecting}>
                  {connecting ? "계정 연결 중…" : "다시 연결"}
                </button>
              ) : (
                <>
                  {!saas.user && (
                    <LoginLink className="account-login">
                      <LogIn size={17} /> Google 로그인
                    </LoginLink>
                  )}
                  {saas.user && (
                    <>
                      <button onClick={() => openAction(saas.openAccount)}>
                        <Settings size={17} /> 계정 관리
                      </button>
                      <button disabled={saas.busy} onClick={() => openAction(saas.logout)}>
                        <LogOut size={17} /> 로그아웃
                      </button>
                    </>
                  )}
                </>
              )}
            </div>
            {saas.offline && (saas.connection.error || saas.error) && (
              <p className="service-error" role="alert">
                {saas.connection.error || saas.error}
              </p>
            )}
          </div>
        </Dialog>
      )}
    </>
  );
}
