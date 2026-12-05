import { Navigate, Outlet, useLocation } from "react-router";
import { useAuth } from "./useAuth";

export default function RequireAuth() {
  const { user, loading, waiting, error, refresh } = useAuth();
  const location = useLocation();
  if (loading || waiting)
    return (
      <main className="auth-page">
        <p role="status">
          {waiting
            ? "서버가 시작되기를 기다리고 있습니다. 연결되면 자동으로 화면을 엽니다."
            : "로그인 상태를 확인하고 있습니다."}
        </p>
      </main>
    );
  if (error)
    return (
      <main className="auth-page">
        <section className="auth-card">
          <h1>서버에 연결할 수 없습니다</h1>
          <p role="alert">{error}</p>
          <p>연결되면 자동으로 화면을 엽니다.</p>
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
