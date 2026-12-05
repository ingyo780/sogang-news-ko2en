import { useState } from "react";
import { Navigate, useLocation } from "react-router";
import { login } from "../api/auth";
import { useAuth } from "../auth/useAuth";
import { asApiError } from "../utils/apiError";

export default function LoginPage() {
  const { user, loading, waiting, setUser, error: connectionError } =
    useAuth();
  const location = useLocation();
  const from: unknown = location.state?.from;
  const destination =
    typeof from === "string" &&
    from.startsWith("/") &&
    !from.startsWith("//") &&
    !from.startsWith("/login") &&
    !from.includes("\\")
      ? from
      : "/";
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [visible, setVisible] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  if (!loading && user) return <Navigate to={destination} replace />;
  return (
    <main className="auth-page">
      <section className="auth-card" aria-labelledby="login-title">
        <span className="auth-mark" aria-hidden="true">
          S
        </span>
        <p className="auth-eyebrow">SOGANG UNIVERSITY</p>
        <h1 id="login-title">서강대 기사 영문화</h1>
        <p className="page-description">관리자 계정으로 로그인해 주세요.</p>
        <form
          className="auth-form"
          onSubmit={async (event) => {
            event.preventDefault();
            if (busy || loading) return;
            setBusy(true);
            setError("");
            try {
              const result = await login(username, password);
              setPassword("");
              setUser(result.user);
            } catch (cause) {
              setPassword("");
              setError(asApiError(cause).message);
            } finally {
              setBusy(false);
            }
          }}
        >
          <label htmlFor="login-id">
            아이디
            <input
              id="login-id"
              name="username"
              autoComplete="username"
              autoCapitalize="none"
              spellCheck={false}
              value={username}
              onChange={(event) => setUsername(event.target.value)}
              maxLength={64}
              required
              disabled={busy || loading}
              autoFocus
            />
          </label>
          <label htmlFor="login-password">비밀번호</label>
          <div className="auth-password">
            <input
              id="login-password"
              name="password"
              type={visible ? "text" : "password"}
              autoComplete="current-password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              maxLength={128}
              required
              disabled={busy || loading}
            />
            <button
              type="button"
              aria-label={visible ? "비밀번호 숨기기" : "비밀번호 보기"}
              aria-pressed={visible}
              onClick={() => setVisible(!visible)}
            >
              {visible ? "숨기기" : "보기"}
            </button>
          </div>
          {error || connectionError ? (
            <p className="error" role="alert">
              {error || connectionError}
            </p>
          ) : (
            waiting && (
              <p role="status">
                서버가 시작되기를 기다리고 있습니다. 잠시 후 로그인할 수
                있습니다.
              </p>
            )
          )}
          <button
            className="auth-submit"
            type="submit"
            disabled={busy || loading}
          >
            {loading ? "확인 중…" : busy ? "로그인 중…" : "로그인"}
          </button>
        </form>
        <p className="auth-footer">
          승인된 관리자만 사용할 수 있는 서비스입니다.
        </p>
      </section>
    </main>
  );
}
