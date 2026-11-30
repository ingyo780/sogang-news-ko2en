import { Link, Outlet } from "react-router";

function Layout() {
  return (
    <div>
      <header>
        <Link to="/">서강대 기사 영문화</Link>
      </header>
      <Outlet />
    </div>
  );
}

export default Layout;