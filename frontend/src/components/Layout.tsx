import { Link, Outlet } from "react-router";

function Layout() {
  return (
    <div className="app-shell">
      <header className="app-header">
        <Link to="/">서강대 기사 영문화</Link>
        <button type="button" disabled title="번역 이력은 연결 예정입니다.">
          번역 이력 (연결 예정)
        </button>
      </header>
      <Outlet />
    </div>
  );
}

export default Layout;
