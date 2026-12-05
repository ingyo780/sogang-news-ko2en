import { useState } from "react";
import { Link, NavLink, Outlet, useLocation } from "react-router";
import AccountDialog from "./AccountDialog";
import { useAuth } from "../auth/useAuth";

// 헤더의 보기 설정 아이콘과 번역·승인 화면이 함께 쓰는 값
export type LayoutContext = {
  viewSettingsOpen: boolean;
  setViewSettingsOpen: (open: boolean) => void;
};

function Layout() {
  const location = useLocation();
  const [viewSettingsOpen, setViewSettingsOpen] = useState(false);
  const [accountOpen, setAccountOpen] = useState(false);
  const { user } = useAuth();
  const onTranslate = location.pathname === "/translate";
  return (
    <div className={`app-shell${onTranslate ? " app-shell-wide" : ""}`}>
      <header className="app-header">
        <Link to="/">서강대 기사 영문화</Link>
        <div className="header-right">
          <nav aria-label="기사 작업 단계">
            <NavLink to="/" end>
              기사 수집
            </NavLink>
            <NavLink to="/translate">번역·승인</NavLink>
            <NavLink to="/publications">승인 완료·게시</NavLink>
          </nav>
          {/* 계정 설정 창 안에서 로그아웃한다 (AccountDialog) */}
          <button
            className="help-button"
            onClick={() => setAccountOpen(true)}
            aria-label="관리자 계정 설정·로그아웃"
          >
            {user?.username}
          </button>
          {onTranslate && (
            <button
              className="icon-button"
              aria-label="보기 설정"
              title="보기 설정"
              onClick={() => setViewSettingsOpen(true)}
            >
              <svg
                viewBox="0 0 24 24"
                width="20"
                height="20"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                aria-hidden="true"
              >
                <path d="M4 6h9M17 6h3M4 12h3M11 12h9M4 18h11M19 18h1" />
                <circle cx="15" cy="6" r="2" />
                <circle cx="9" cy="12" r="2" />
                <circle cx="17" cy="18" r="2" />
              </svg>
            </button>
          )}
        </div>
      </header>
      <Outlet
        context={
          { viewSettingsOpen, setViewSettingsOpen } satisfies LayoutContext
        }
      />
      {accountOpen && <AccountDialog onClose={() => setAccountOpen(false)} />}
    </div>
  );
}

export default Layout;
