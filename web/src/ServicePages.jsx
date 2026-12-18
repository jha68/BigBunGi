import { createContext, useContext, useEffect, useRef, useState } from "react";
import { X } from "lucide-react";
import Brand from "./Brand.jsx";
import Dialog from "./Dialog.jsx";
import ThemeToggle from "./ThemeToggle.jsx";
import { AI_BETA_POLICY } from "./ai-quota.js";
import { accountApi } from "./saas-client.js";
import { POLICY_VERSION, SERVICE_CONTACT } from "../../shared/service-policy.mjs";
import "./service.css";
import { guestJournal, guestCandidates, GUEST_REVIEW_STORAGE } from "./guest-journal.js";
const operator = SERVICE_CONTACT.operator || "빅분기 운영자";
const ServiceDialogContext = createContext(null);
const documents = {
  "/terms": { title: "이용약관", Content: Terms },
  "/privacy": { title: "개인정보 처리방침", Content: Privacy },
  "/support": { title: "문의·오류 신고", Content: Support },
};

export function LoginLink({ className, children }) {
  const [failed, setFailed] = useState(false);
  async function navigate(event) {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    try {
      await guestJournal.flush();
      location.assign("/start");
    } catch {
      setFailed(true);
    }
  }
  return <>
    <a href="/start" className={className} onClick={navigate}>{children}</a>
    {failed && <span role="alert" className="service-error">학습 기록 저장을 확인하지 못했습니다. 다시 시도해 주세요.</span>}
  </>;
}

export function ServiceLink({ href, children }) {
  const open = useContext(ServiceDialogContext);
  return (
    <a
      href={href}
      aria-haspopup={open ? "dialog" : undefined}
      onClick={(event) => {
        if (
          !open || event.defaultPrevented || event.metaKey || event.ctrlKey ||
          event.shiftKey || event.altKey || event.button !== 0
        ) return;
        event.preventDefault();
        open(href);
      }}
    >
      {children}
    </a>
  );
}

export function ServiceLinks() {
  return (
    <nav className="service-links" aria-label="서비스 안내">
      {Object.entries(documents).map(([href, { title }]) => (
        <ServiceLink key={href} href={href}>{title}</ServiceLink>
      ))}
    </nav>
  );
}

export function ServiceDialogs({ children }) {
  const directPath = documents[location.pathname] ? location.pathname : null;
  const [path, setPath] = useState(directPath);

  function close() {
    setPath(null);
    if (directPath) location.replace("/");
  }

  return (
    <ServiceDialogContext.Provider value={setPath}>
      {children}
      {path && <ServiceDialog path={path} onClose={close} />}
    </ServiceDialogContext.Provider>
  );
}

function ServiceDialog({ path, onClose }) {
  const title = useRef(null), body = useRef(null);
  const { title: heading, Content } = documents[path];

  useEffect(() => {
    body.current.scrollTop = 0;
    title.current.focus();
  }, [path]);

  return (
    <Dialog className="service-dialog" aria-labelledby="service-dialog-title" onDismiss={onClose}>
      <header className="dialog-heading">
        <h1 id="service-dialog-title" ref={title} tabIndex={-1}>{heading}</h1>
        <button className="dialog-close" type="button" aria-label="닫기" onClick={onClose}>
          <X size={20} aria-hidden="true" />
        </button>
      </header>
      <div className="dialog-body service-dialog-body" ref={body}>
        <Content />
      </div>
    </Dialog>
  );
}

function Signup() {
  const [guestCount, setGuestCount] = useState(null);
  useEffect(() => { let live = true; guestJournal.read().then(journal => { if (live) setGuestCount(guestCandidates(journal).length); }).catch(() => {}); return () => { live = false; }; }, []);
  const [agreed, setAgreed] = useState(false), [age, setAge] = useState(false);
  const [busy, setBusy] = useState(false), [error, setError] = useState("");
  async function start(event) {
    event.preventDefault(); setBusy(true); setError("");
    try {
      const { url } = await accountApi()("/auth/google", "POST", {
        termsVersion: agreed ? POLICY_VERSION : "", privacyVersion: POLICY_VERSION, ageConfirmed: age,
      });
      localStorage.removeItem(GUEST_REVIEW_STORAGE);
      location.assign(url);
    } catch (error) {
      setError(error.status === 429 ? "로그인 요청이 많습니다. 잠시 후 다시 시도해 주세요." : error.message);
      setBusy(false);
    }
  }
  return <>
    <p className="service-eyebrow">무료 베타 · 계정 연결</p>
    <h1>학습 기록을 계정에 보관하세요</h1>
    <p>Google 계정으로 처음 로그인하면 빅분기 계정이 만들어집니다. 계정 없이도 문제 풀이와 채점을 이용할 수 있습니다.</p>
    <div className="service-notice">
      <strong>로그인 전에 확인해 주세요</strong>
      <ul>
        <li>Google에서 계정 식별자, 이메일 주소, 이름을 받아 로그인과 계정 구분에 사용합니다.</li>
        <li>로그인 후 코드·답안·노트·학습 결과는 계정별로 서버에 저장됩니다. 응시 중인 모의시험은 이 브라우저에 저장됩니다.</li>
        <li>로그인 후 이 브라우저에서 수정한 항목을 확인해 계정 기록에 가져올 수 있습니다.{guestCount > 0 && ` 현재 확인할 항목은 ${guestCount}개입니다.`} 선택하지 않은 항목은 계정 기록을 유지하며, 예전 비회원 기록은 직접 선택합니다.</li>
        <li>{AI_BETA_POLICY} 탈퇴 후 30일 안에 같은 Google 계정으로 다시 가입하면 이전 사용 횟수가 이어집니다.</li>
        <li>계정 메뉴에서 탈퇴할 수 있습니다. 개인정보 열람·정정·삭제 요청은 <ServiceLink href="/support">문의하기</ServiceLink>로도 접수할 수 있습니다.</li>
      </ul>
    </div>
    <p>계정 제공에 필요한 개인정보는 계약 체결·이행을 위해 처리합니다. 자세한 항목·보관 기간·위탁 사항은 <ServiceLink href="/privacy">개인정보 처리방침</ServiceLink>에서 확인하세요. 마케팅 수신 동의는 받지 않습니다.</p>
    <form onSubmit={start} className="service-form">
      <label className="service-check"><input type="checkbox" checked={agreed} onChange={e => setAgreed(e.target.checked)} required />
        <span>[필수] <ServiceLink href="/terms">이용약관</ServiceLink>에 동의합니다.</span></label>
      <label className="service-check"><input type="checkbox" checked={age} onChange={e => setAge(e.target.checked)} required />
        <span>만 14세 이상입니다. 현재 베타의 계정 기능은 만 14세 이상에게 제공합니다.</span></label>
      {error && <p role="alert" className="service-error">{error} <ServiceLink href="/support">문의하기</ServiceLink></p>}
      <button className="service-primary" disabled={!agreed || !age || busy}>{busy ? "Google 연결 중…" : "동의하고 Google로 계속"}</button>
      <a href="/">비회원으로 학습하기</a>
    </form>
  </>;
}

function Terms() {
  return <><p className="policy-date">시행일·버전: {POLICY_VERSION}</p>
    <h2>무료 베타 이용</h2><p>빅분기는 빅데이터분석기사 실기 학습을 위한 문제·모의시험·브라우저 Python 실행·채점·수동 노트를 무료로 제공합니다.</p>
    <h2>AI 이용 한도</h2>
    <p>{AI_BETA_POLICY} 홈·연습 문제·모의시험에서 쓰는 횟수를 모두 합산합니다. 답변이나 노트 생성이 정상적으로 끝나면 1회 사용한 것으로 계산합니다. 이전 사용분도 포함하며 매월 초기화되지 않습니다. 대화를 지워도 사용한 횟수는 돌아오지 않습니다. 탈퇴 후 30일 안에 같은 Google 계정으로 다시 가입하면 이전 사용 횟수가 이어지고, 마지막 요청 후 10분이 지날 때까지 AI 이용이 제한될 수 있습니다.</p>
    <p>최근 10분 동안의 요청 수에는 서버가 접수한 뒤 실패하거나 중지한 요청도 포함됩니다. 이전 답변을 다시 보거나 AI 생성 없이 학습 기록을 조회할 때는 횟수를 사용하지 않습니다. 서비스 전체의 하루 사용 한도에 도달하면 개인별 횟수가 남아 있어도 AI 생성이 일시 중지될 수 있습니다. AI 답변은 틀릴 수 있으므로 실행 결과와 해설을 함께 확인하세요.</p>
    <h2>계정과 기록</h2><p>계정 기능은 만 14세 이상에게 제공합니다. Google 계정 접근 권한은 이용자가 관리합니다. 비회원 기록은 사용하는 브라우저에, 로그인한 학습 기록은 계정별로 보관됩니다. 브라우저 데이터 삭제 시 비회원 기록은 사라질 수 있습니다.</p>
    <h2>학습 자료의 범위</h2><p>이 서비스는 공식 시험 주관기관의 서비스가 아닙니다. 문제·데이터·연습 채점은 학습용이며 실제 시험 문제·채점 결과·합격을 보장하지 않습니다. 문제 오류는 문제 번호와 함께 신고해 주세요.</p>
    <h2>이용자의 권리와 이용 제한</h2><p>타인의 계정 이용, 다른 이용자의 정보 침해, 여러 계정이나 자동화 도구를 이용한 한도 우회, 서비스 방해나 취약점 악용은 금지합니다. 제한이 필요한 경우 사유와 문의 방법을 안내하며, 긴급한 보호 조치가 필요하면 먼저 제한한 뒤 설명할 수 있습니다. 운영자의 책임은 관계 법령에 따릅니다.</p>
    <h2>탈퇴·변경·장애</h2><p>계정 메뉴에서 탈퇴할 수 있으며 삭제 범위는 확인 화면과 개인정보 처리방침에 안내합니다. 중요한 서비스·약관 변경과 예정된 중단은 서비스 내 안내로 알립니다. 장애나 기록 문제는 <ServiceLink href="/support">문의·오류 신고</ServiceLink>로 알려주세요.</p>
  </>;
}

const privacyRecords = [
  ["Google 계정 식별자, 이메일, 이름", "계정 생성·인증·계정 구분", "회원 탈퇴 시까지"],
  ["코드, 답안, 노트·강조, 채점·모의시험 결과, 저장된 AI 대화·응답", "계정별 학습 기록 보관·복원", "회원 탈퇴 시까지. 개별 기록을 수정·삭제할 수 있습니다."],
  ["약관 버전, 개인정보 안내 버전, 동의 시각", "가입 의사와 적용 문서 확인", "회원 탈퇴 시까지"],
  ["AI 응답 유실 복구용 답변 사본", "중복 생성·차감 없이 답변 복구", "24시간 동안 재조회 가능. 만료 후 15분 주기 작업으로 본문 삭제. 대화를 지우면 즉시 삭제"],
  ["AI 요청 번호·시각·처리 상태·사용 횟수, 비회원 가져오기 처리 번호", "이용 한도 적용·중복 처리 방지·저장 결과 확인", "회원 탈퇴 시까지. 답변·비회원 기록 본문은 이 처리 내역에 보관하지 않음"],
  ["로그인 세션, 임시 로그인 요청", "로그인 유지·요청 검증", "세션 최대 30일, 임시 요청 최대 10분. 로그아웃·탈퇴 시 세션 종료"],
  ["Google 계정 식별자에서 만든 가명값, 누적 AI 사용 횟수, 마지막 AI 요청 시각", "탈퇴와 재가입을 통한 AI 한도 우회 방지", "탈퇴 후 30일"],
  ["탈퇴한 계정의 내부 식별자와 삭제 시각", "백업 복구 시 삭제 내역 재적용", "30일"],
  ["문의 발신 이메일, 문의 내용과 이용자가 보낸 첨부 자료", "문의 답변·오류 확인·권리 요청 처리", "문의 처리 완료 후 지체 없이 삭제. 법령상 별도 보관이 필요하면 사유·기간 안내"],
];

function Privacy() {
  return <><p className="policy-date">시행일·버전: {POLICY_VERSION} · 대상: bigbungi.com 무료 베타</p>
    <p>{operator}는 아래와 같이 개인정보를 처리합니다. 개인정보 관련 문의·권리 행사는 <ServiceLink href="/support">문의하기</ServiceLink>를 이용해 주세요.</p>
    <h2>처리 항목·목적·보유 기간</h2>
    <div className="service-table"><table aria-label="처리 항목·목적·보유 기간">
      <thead><tr><th scope="col">항목</th><th scope="col">목적</th><th scope="col">보유 기간</th></tr></thead>
      <tbody>{privacyRecords.map(([item, purpose, retention]) =>
        <tr key={item}>
          <th scope="row">{item}</th>
          <td><span className="policy-field" aria-hidden="true">목적</span>{purpose}</td>
          <td><span className="policy-field" aria-hidden="true">보유 기간</span>{retention}</td>
        </tr>
      )}</tbody>
    </table></div>
    <p>계정과 학습 기록은 서비스 계약의 체결·이행을 위해 처리합니다. 선택적 마케팅 정보를 수집하지 않습니다. 문의 이메일에는 답변받을 주소와 해결에 필요한 최소한의 내용만 적어주세요. 비밀번호·API 키·주민등록번호 등 민감한 정보는 보내지 마세요.</p>
    <h2>브라우저 저장과 쿠키</h2><p>코드·답안·노트·모의시험 기록을 브라우저 저장소에도 보관합니다. 로그인 상태 유지와 Google 로그인 요청 검증에 필요한 쿠키를 사용합니다. 외부 추적 스크립트를 사용하지 않습니다. 쿠키를 차단하면 계정 기능을 사용하기 어려울 수 있습니다.</p>
    <h2>서비스 제공업체와 국외 처리</h2>
    <p>Cloudflare, Inc.(미국)에 웹 서비스 제공과 계정별 기록의 보관을 위탁합니다. 접속·로그인·저장 시 계정·학습 정보와 IP 주소·요청 정보가 암호화된 통신으로 전달됩니다. 국내 전용 저장을 보장하지 않으며, 처리 위치는 Cloudflare의 글로벌 네트워크와 데이터 배치에 따릅니다. 계정·학습 정보는 위 보유 기간과 아래 복구용 사본 기간을 적용합니다. <a href="https://www.cloudflare.com/network/" target="_blank" rel="noreferrer">네트워크 국가 목록</a> · <a href="https://developers.cloudflare.com/d1/configuration/data-location/" target="_blank" rel="noreferrer">데이터 배치 안내</a> · <a href="https://www.cloudflare.com/ko-kr/privacypolicy/" target="_blank" rel="noreferrer">Cloudflare 처리방침</a> · 개인정보 문의: privacyquestions@cloudflare.com</p>
    <p>Google LLC(미국)의 로그인 서비스와 Gmail 문의 메일을 이용합니다. 로그인할 때 인증 요청 정보가, 문의 이메일을 보낼 때 발신 주소·본문·첨부 자료가 Google을 통해 처리됩니다. Google 계정 비밀번호는 빅분기가 받지 않습니다. Google 자체 서비스의 처리 국가·보유 기간과 권리 행사는 <a href="https://policies.google.com/privacy?hl=ko" target="_blank" rel="noreferrer">Google 개인정보처리방침</a>을 확인해 주세요. 운영자가 수신한 문의 메일은 위 문의 보유 기간에 따라 직접 삭제합니다.</p>
    <p>홈에서 질문의 참고 범위를 브라우저가 판단합니다. 목록 조회와 원문 모아보기에는 외부 AI를 사용하지 않습니다. 답변 생성이 필요한 경우 질문과 선택한 범위의 문제 제목·노트·형광펜·과거 AI 문답 중 필요한 자료를 OpenAI(미국)의 API로 전송합니다. 답변 API의 응답 저장 옵션은 끄며, API 데이터의 모델 학습과 보안 로그 보유는 OpenAI API 데이터 처리 정책을 따릅니다. <a href="https://developers.openai.com/api/docs/guides/your-data" target="_blank" rel="noreferrer">OpenAI API 데이터 처리 정책</a></p>
    <p>연습 문제나 모의시험에서 AI에게 질문하거나 복습 노트를 생성하면 Cloudflare Workers AI가 답변을 생성합니다. 질문에 포함된 문제·코드·선택한 실행 결과와 문제별 AI 대화, 모의시험 복습 시 기준 풀이·채점 결과, 노트 생성 시 해당 문답과 요청 사항을 처리합니다. 모델 응답 저장 옵션은 끕니다. <a href="https://developers.cloudflare.com/workers-ai/platform/data-usage/" target="_blank" rel="noreferrer">Workers AI 데이터 처리 안내</a></p>
    <p>계정 제공에 필요한 위탁·보관은 계약 체결·이행을 위해 처리합니다. 계정 정보의 국외 보관을 원하지 않으면 계정을 만들지 않고 학습하거나 탈퇴·처리정지를 요청할 수 있습니다. 비회원도 웹페이지 제공에 필요한 Cloudflare 전송은 발생합니다.</p>
    <h2>삭제와 복구용 사본</h2><p>무료 베타 계정을 탈퇴하면 계정 정보, 학습 기록, 저장된 AI 대화·응답과 모든 로그인 세션을 운영 데이터베이스에서 삭제합니다. 한도 우회 방지와 백업 복구 시 삭제 내역 재적용을 위한 최소 정보는 위 표에 따라 탈퇴 후 30일간 별도로 보관합니다. 현재 브라우저의 해당 계정 저장소도 정리합니다. 다른 기기의 브라우저 사본은 해당 기기에서 직접 삭제할 수 있습니다. 비회원 기록은 해당 브라우저에 저장됩니다.</p>
    <p>Cloudflare D1의 복구용 사본은 요금제에 따라 7일 또는 최대 30일까지 남을 수 있습니다. 복구 작업 시 삭제 내역을 먼저 보존하고 다시 적용합니다. <a href="https://developers.cloudflare.com/d1/reference/time-travel/" target="_blank" rel="noreferrer">복구용 사본 안내</a></p>
    <p>AI 대화의 ‘지우기’는 해당 대화 목록과 재시도용 답변 사본을 함께 삭제합니다. 요청 번호·처리 상태·차감 여부는 중복 생성을 막기 위해 남기며 삭제한 답변은 다시 조회할 수 없습니다. 별도로 저장한 수동·AI 노트는 유지되므로 노트에서 직접 수정·삭제할 수 있습니다. 복구용 사본이 24시간 후 만료되어도 대화 목록에 저장된 내용은 유지됩니다.</p>
    <p>비회원 변경 내역은 이 브라우저에 보관합니다. 로그인 후 선택한 항목만 해당 계정에 가져오며, 선택하지 않은 계정 기록은 유지합니다. 가져오기 성공 후 같은 변경분을 반복 반영하지 않지만 비회원 원본은 브라우저에 남습니다.</p>
    <h2>열람·정정·삭제·처리정지와 연락처</h2><p>로그인한 계정 메뉴에서 탈퇴할 수 있습니다. 계정에 접근하지 못하는 경우에도 <ServiceLink href="/support">문의하기</ServiceLink>로 요청할 수 있습니다. 본인 확인에 필요한 최소한의 정보를 확인한 뒤 처리 결과를 안내합니다. 다른 법령에 따라 보관이 필요한 자료가 있다면 보관 사유와 기간을 설명합니다.</p>
    <p>개인정보 문의: 하준서{SERVICE_CONTACT.email && <> · <a href={`mailto:${SERVICE_CONTACT.email}`}>{SERVICE_CONTACT.email}</a></>}</p>
  </>;
}

function Support() {
  const [category, setCategory] = useState("접속·저장 오류"), [problem, setProblem] = useState("");
  const [description, setDescription] = useState(""), [draft, setDraft] = useState(null), [copyStatus, setCopyStatus] = useState("");
  const draftHeading = useRef(null), draftText = useRef(null);
  useEffect(() => {
    if (draft) draftHeading.current?.focus();
  }, [draft]);
  async function copyDraft() {
    try {
      await navigator.clipboard.writeText(draftText.current.value);
      setCopyStatus("복사했습니다.");
    } catch {
      draftText.current.select();
      setCopyStatus("선택된 내용을 직접 복사해 주세요.");
    }
  }
  const subject = `[빅분기 문의] ${category}${problem.trim() ? " · " + problem.trim() : ""}`;
  return <><p>로그인하지 않아도 문의할 수 있습니다. {operator}에게 필요한 내용을 이메일로 보내주세요.</p>
    {SERVICE_CONTACT.email ? <p>문의 주소: <a href={`mailto:${SERVICE_CONTACT.email}`}>{SERVICE_CONTACT.email}</a></p> : <p role="status">문의 이메일을 연결하는 중입니다.</p>}
    <p>비밀번호·인증번호·API 키·개인정보가 보이는 화면은 보내지 마세요. 계정·삭제 문의는 가능하면 가입에 사용한 이메일로 보내주세요.</p>
    <form className="service-form" onChange={() => { setDraft(null); setCopyStatus(""); }} onSubmit={event => {
      event.preventDefault();
      setDraft({ subject, body: `문의 유형: ${category}\n문제 번호: ${problem.trim() || "해당 없음"}\n\n${description.trim()}\n\n발생 시각·기기·브라우저(선택):\n` });
    }}>
      <label><span id="support-category-label">문의 유형</span><select aria-labelledby="support-category-label" value={category} onChange={e => setCategory(e.target.value)}><option>접속·저장 오류</option><option>문제·정답 오류</option><option>계정·개인정보·탈퇴</option><option>기타 의견</option></select></label>
      <label>문제 번호 또는 회차 (선택)<input value={problem} onChange={e => setProblem(e.target.value)} maxLength={100} placeholder="예: 작업형 1유형 3번" /></label>
      <label>문의 내용<textarea value={description} onChange={e => setDescription(e.target.value)} required maxLength={5000} rows={6} placeholder="어떤 작업에서 무엇이 발생했는지 적어주세요." /></label>
      <button className="service-primary" type="submit">이메일 초안 만들기</button>
    </form>
    {draft && <section className="service-notice" aria-label="문의 이메일 초안">
      <h2 ref={draftHeading} tabIndex={-1}>메일 앱에서 전송을 완료해 주세요</h2><p role="status">초안이 준비되었습니다. 아직 운영자에게 전송되지는 않았습니다.</p>
      <textarea ref={draftText} aria-label="복사할 문의 내용" value={draft.subject + "\n\n" + draft.body} readOnly rows={8} />
      <div className="service-actions">{SERVICE_CONTACT.email && <a className="service-primary" href={`mailto:${SERVICE_CONTACT.email}?subject=${encodeURIComponent(draft.subject)}&body=${encodeURIComponent(draft.body)}`}>메일 앱에서 보내기</a>}
        <button onClick={copyDraft}>문의 내용 복사</button><span role="status">{copyStatus}</span></div>
      <p>메일 앱이 열리지 않으면 표시된 주소와 내용을 복사해 사용 중인 이메일에서 보내주세요. 답변은 보내신 이메일로 안내합니다.</p>
    </section>}
  </>;
}

function AuthError() {
  const reason = new URLSearchParams(location.search).get("reason");
  return <><h1>{reason === "cancelled" ? "Google 로그인을 취소했습니다" : "로그인을 완료하지 못했습니다"}</h1>
    <p>{reason === "cancelled" ? "지금 계정을 연결하지 않아도 무료 학습을 이용할 수 있습니다." : reason === "expired" ? "로그인 요청이 만료되었거나 계정을 확인하지 못했습니다. 가입 안내에서 다시 시작해 주세요." : "일시적인 연결 문제일 수 있습니다. 잠시 후 다시 시도해 주세요."}</p>
    <div className="service-actions"><a className="service-primary" href="/start">다시 로그인</a><a href="/">학습 홈으로</a><ServiceLink href="/support">문의하기</ServiceLink></div>
  </>;
}

function AccountDeleted() {
  return <><h1>계정이 삭제되었습니다</h1><p>계정 정보와 서버의 학습 기록·AI 대화 및 응답을 삭제하고 모든 기기의 로그인을 종료했습니다.</p>
    <p>다른 기기의 브라우저 사본은 해당 기기에서 직접 지워주세요. 비회원 기록은 유지되며 계속 무료로 학습할 수 있습니다. 30일 안에 같은 Google 계정으로 다시 가입하면 이전 AI 사용 횟수가 이어집니다. 복구용 사본과 한도 관리 정보의 보관 기간은 <ServiceLink href="/privacy">개인정보 처리방침</ServiceLink>에서 확인할 수 있습니다.</p>
    <div className="service-actions"><a className="service-primary" href="/">비회원으로 학습하기</a><ServiceLink href="/support">문의하기</ServiceLink></div></>;
}

export default function ServicePage({ path }) {
  const Content = { "/start": Signup, "/auth/error": AuthError, "/account/deleted": AccountDeleted }[path];
  return <main className="service-page"><header><Brand /><ThemeToggle /></header>
    {Content && <article><Content /></article>}<footer><ServiceLinks /><a href="/">학습 홈으로</a></footer>
  </main>;
}
