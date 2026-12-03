import { Link, NavLink, Outlet, useLocation } from "react-router";

function Layout() {
  const location = useLocation();
  return (
    <div
      className={`app-shell${location.pathname === "/translate" ? " app-shell-wide" : ""}`}
    >
      <header className="app-header">
        <Link to="/">서강대 기사 영문화</Link>
        <nav aria-label="기사 작업 단계">
          <NavLink to="/" end>
            기사 수집
          </NavLink>
          <NavLink to="/translate">번역·검증</NavLink>
          <NavLink to="/publications">검증 완료·게시</NavLink>
        </nav>
      </header>
      <Outlet />
    </div>
  );
}

export default Layout;
