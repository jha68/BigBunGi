import { useEffect, useRef, useState } from "react";
import {
  BookOpen,
  Bookmark,
  CheckCircle2,
  ChevronRight,
  Circle,
  ClipboardList,
  Database,
  FlaskConical,
  Home,
  PanelLeftClose,
  PanelLeftOpen,
  Search,
  X,
} from "lucide-react";
import Brand from "./Brand.jsx";
import { SaaSProfile } from "./AccountDialogs.jsx";
import RetryMark from "./RetryMark.jsx";
import ThemeToggle from "./ThemeToggle.jsx";

const TYPE_INFO = {
  1: {
    name: "데이터 전처리",
    icon: Database,
  },
  2: {
    name: "머신러닝 모델링",
    icon: FlaskConical,
  },
  3: {
    name: "통계 분석",
    icon: BookOpen,
  },
};

export function useSidebar() {
  const [navOpen, setNavOpen] = useState(false);
  const [navCollapsed, setNavCollapsed] = useState(false);
  const [smallScreen, setSmallScreen] = useState(() => matchMedia("(max-width: 960px)").matches);
  const [reviewOnly, setReviewOnly] = useState(false);
  const [search, setSearch] = useState("");
  const navToggle = useRef(null);
  const navClose = useRef(null);
  const navWasOpen = useRef(false);
  const navVisible = smallScreen ? navOpen : !navCollapsed;

  useEffect(() => {
    const query = matchMedia("(max-width: 960px)");
    const changed = (event) => {
      setSmallScreen(event.matches);
      setNavOpen(false);
    };
    query.addEventListener("change", changed);
    return () => query.removeEventListener("change", changed);
  }, []);
  function closeNav() {
    if (smallScreen) setNavOpen(false);
    else {
      setNavCollapsed(true);
      navToggle.current?.focus();
    }
  }
  useEffect(() => {
    if (!navOpen) {
      if (navWasOpen.current && !document.querySelector("dialog[open]"))
        navToggle.current?.focus({ preventScroll: true });
      navWasOpen.current = false;
      return;
    }
    navWasOpen.current = true;
    navClose.current?.focus({ preventScroll: true });
    const handleDrawerKey = (e) => {
      if (e.isComposing || e.defaultPrevented || document.querySelector("dialog[open]")) return;
      if (e.key === "Tab") {
        const items = document
          .getElementById("problem-sidebar")
          .querySelectorAll("a[href], button:enabled, input:enabled");
        const first = items[0],
          last = items[items.length - 1];
        if ((e.shiftKey && e.target === first) || (!e.shiftKey && e.target === last)) {
          e.preventDefault();
          (e.shiftKey ? last : first).focus();
        }
      }
      if (e.key === "Escape") {
        e.preventDefault();
        setNavOpen(false);
      }
    };
    document.addEventListener("keydown", handleDrawerKey, true);
    return () => document.removeEventListener("keydown", handleDrawerKey, true);
  }, [navOpen]);
  function changeReviewFilter(active) {
    if (active === reviewOnly) return;
    setReviewOnly(active);
    setSearch("");
  }

  return {
    navOpen,
    navCollapsed,
    navVisible,
    smallScreen,
    navToggle,
    navClose,
    closeNav,
    reviewOnly,
    changeReviewFilter,
    search,
    setSearch,
    hideDrawer: () => setNavOpen(false),
    toggle: () =>
      smallScreen ? setNavOpen((open) => !open) : setNavCollapsed((collapsed) => !collapsed),
  };
}

export function TopBar({ sidebar, selectHome, title }) {
  const { navVisible, navToggle, smallScreen } = sidebar;
  return (
    <header className="topbar">
      <div className="breadcrumb">
        <button
          ref={navToggle}
          className="sidebar-toggle"
          onClick={sidebar.toggle}
          aria-label={navVisible ? "문제 목록 접기" : "문제 목록 열기"}
          title={navVisible ? "문제 목록 접기" : "문제 목록 열기"}
          aria-expanded={navVisible}
          aria-controls="problem-sidebar"
        >
          {navVisible ? <PanelLeftClose size={19} /> : <PanelLeftOpen size={19} />}
        </button>
        {navVisible && !smallScreen ? <span>실기 연습실</span> : <Brand onClick={selectHome} />}
        <ChevronRight size={14} />
        <strong>{title}</strong>
      </div>
      <ThemeToggle />
    </header>
  );
}

export default function ProblemSidebar({
  sidebar,
  catalog,
  selected,
  kind,
  progress,
  toggleRetryMark,
  practiceSaveFailed,
  select,
  selectHome,
  selectMockExam,
}) {
  const {
    navOpen,
    navVisible,
    smallScreen,
    navClose,
    closeNav,
    reviewOnly,
    changeReviewFilter,
    search,
    setSearch,
  } = sidebar;
  const searchInput = useRef(null);
  const reviewFilter = useRef(null);
  const inMockExam = selected === "mock-exam";
  function selectType(type) {
    const problems = catalog
      .filter((problem) => problem.type === type)
      .sort((a, b) => a.number - b.number);
    const next = problems.find((problem) => !progress[problem.id]?.passed) || problems[0];
    changeReviewFilter(false);
    setSearch("");
    if (next) select(next.id);
  }
  const solvedProblems = catalog.filter((p) => progress[p.id]?.passed);
  const solved = solvedProblems.length;
  const reviewProblems = catalog.filter((p) => progress[p.id]?.retryMarked === true);
  const totalProblems = catalog.length;
  const typeCounts = Object.fromEntries(
    [1, 2, 3].map((type) => [type, catalog.filter((p) => p.type === type).length]),
  );
  const listedProblems = reviewOnly ? reviewProblems : catalog.filter((p) => p.type === kind);
  const query = search.trim().toLowerCase();
  const visible = listedProblems.filter((p) =>
    [p.id, p.title, ...p.tags].join(" ").toLowerCase().includes(query),
  );
  function clearSearch() {
    setSearch("");
    searchInput.current?.focus();
  }
  return (
    <>
      <aside
        role={navOpen ? "dialog" : undefined}
        aria-modal={navOpen || undefined}
        id="problem-sidebar"
        className={`sidebar ${navOpen ? "open" : ""}`}
        aria-label="문제 메뉴"
        aria-hidden={!navVisible}
        inert={!navVisible}
      >
        <button className="sidebar-close" ref={navClose} aria-label="문제 목록 닫기" onClick={closeNav}>
          <X size={19} />
        </button>
        <Brand onClick={selectHome} subtitle />
        <div className="sidebar-navigation">
          <div className="type-nav">
            <button
              className={`sidebar-home ${selected === "home" && !reviewOnly ? "active" : ""}`}
              aria-current={selected === "home" && !reviewOnly ? "page" : undefined}
              onClick={selectHome}
            >
              <Home size={17} /> 학습 홈
            </button>
            <button
              className={`sidebar-home ${inMockExam ? "active" : ""}`}
              aria-current={inMockExam ? "page" : undefined}
              onClick={selectMockExam}
            >
              <ClipboardList size={17} /> 모의시험 연습하기
            </button>
            {[1, 2, 3].map((type) => {
              const Icon = TYPE_INFO[type].icon;
              const passed = solvedProblems.filter((p) => p.type === type).length;
              const active = !reviewOnly && selected !== "home" && !inMockExam && kind === type;
              return (
                <button
                  key={type}
                  className={`type-button ${active ? "active" : ""}`}
                  aria-current={active ? "true" : undefined}
                  onClick={() => selectType(type)}
                >
                  <Icon size={18} />
                  <span>
                    <strong>작업형 {type}유형</strong>
                    <small>{TYPE_INFO[type].name}</small>
                  </span>
                  <span className="type-count">
                    {passed}
                    <em>/{typeCounts[type]}</em>
                  </span>
                </button>
              );
            })}
            <button
              ref={reviewFilter}
              className="review-filter"
              aria-pressed={reviewOnly}
              onClick={() => changeReviewFilter(!reviewOnly)}
            >
              <Bookmark size={16} aria-hidden="true" />
              다시 풀 문제
              <span className="review-count">{reviewProblems.length}</span>
            </button>
          </div>
          {((selected !== "home" && !inMockExam) || reviewOnly) && (
            <>
              <div className="question-list-heading">
                <span>{reviewOnly ? "다시 풀 문제 목록" : "문제 목록"}</span>
                <span aria-live="polite">
                  {query ? `검색 결과 ${visible.length}개` : `${listedProblems.length}문제`}
                </span>
              </div>
              <div className="search-field">
                <Search size={14} />
                <input
                  ref={searchInput}
                  aria-label="문제 검색"
                  placeholder="문제 번호·제목·키워드 검색"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                />
                {search && (
                  <button aria-label="검색 지우기" onClick={clearSearch}>
                    <X size={12} />
                  </button>
                )}
              </div>
              <nav className="question-list" aria-label={reviewOnly ? "다시 풀 문제 목록" : "문제 목록"}>
                {visible.map((p) => (
                  <div className="question-row" key={p.id}>
                    <button
                      onClick={() => select(p.id)}
                      className={`question-link ${selected === p.id ? "selected" : ""}`}
                      aria-current={selected === p.id ? "page" : undefined}
                    >
                      <span className="question-number">
                        {reviewOnly && `${p.type}유형 `}
                        {String(p.number).padStart(2, "0")}
                      </span>
                      <span className="question-name">{p.title}</span>
                      {progress[p.id]?.passed ? (
                        <CheckCircle2 size={14} className="solved-icon" />
                      ) : selected === p.id ? (
                        <span className="current-dot" />
                      ) : (
                        <Circle size={12} className="pending-icon" />
                      )}
                    </button>
                    {(progress[p.id]?.passed || progress[p.id]?.retryMarked) && (
                      <RetryMark
                        compact
                        problemTitle={p.title}
                        marked={progress[p.id].retryMarked === true}
                        onToggle={() => {
                          if (reviewOnly) reviewFilter.current?.focus();
                          toggleRetryMark(p.id);
                        }}
                      />
                    )}
                  </div>
                ))}
                {!visible.length && (
                  <div className="no-search">
                    {reviewOnly && !listedProblems.length ? <Bookmark size={18} /> : <Search size={18} />}
                    <p>
                      {reviewOnly && !listedProblems.length
                        ? "다시 풀기 표시를 한 문제가 없습니다."
                        : "검색 결과가 없습니다."}
                    </p>
                    {query && <button onClick={clearSearch}>검색 초기화</button>}
                  </div>
                )}
              </nav>
            </>
          )}
        </div>
        <div className="sidebar-bottom">
          <SaaSProfile solved={solved} total={totalProblems} practiceSaveFailed={practiceSaveFailed} />
        </div>
      </aside>
      {smallScreen && navOpen && (
        <button
          className="nav-backdrop"
          tabIndex={-1}
          aria-label="목록 바깥 영역을 눌러 닫기"
          onClick={closeNav}
        />
      )}
    </>
  );
}
