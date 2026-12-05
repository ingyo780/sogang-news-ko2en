import { Navigate, Outlet, useLocation } from "react-router";
import { useAuth } from "./useAuth";

export default function RequireAuth() {
  const { user, loading, error, refresh } = useAuth();
  const location = useLocation();
  if (loading)
    return (
      <main className="auth-page">
        <p role="status">로그인 상태를 확인하고 있습니다.</p>
      </main>
    );
  if (error)
    return (
      <main className="auth-page">
        <section className="auth-card">
          <h1>서버에 연결할 수 없습니다</h1>
          <p role="alert">{error}</p>
          <button onClick={() => void refresh()}>다시 시도</button>
        </section>
      </main>
    );
  if (!user)
    return (
      <Navigate
        to="/login"
        replace
        state={{ from: location.pathname + location.search + location.hash }}
      />
    );
  return <Outlet />;
}
