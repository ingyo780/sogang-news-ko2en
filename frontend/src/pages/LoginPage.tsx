import { useState } from "react";
import { Navigate, useLocation } from "react-router";
import { login } from "../api/auth";
import { useAuth } from "../auth/useAuth";
import { asApiError } from "../utils/apiError";
import Brand from "../components/Brand";
import VisibilityToggle from "../components/VisibilityToggle";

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
      <aside className="auth-intro" aria-label="서비스 소개">
        <Brand showUniversity />
        <div className="auth-intro-copy">
          <p className="eyebrow">SOGANG NEWS TRANSLATION</p>
          <p className="auth-intro-title">
            서강의 소식을<br />세계와 잇다.
          </p>
          <p>
            기사 수집부터 영문 번역, 검토와 게시까지.<br />
            서강의 이야기가 더 넓은 세상에 닿도록.
          </p>
        </div>
        <ol className="auth-steps" aria-label="기사 영문화 과정">
          <li><span>01</span> 기사 수집</li>
          <li><span>02</span> 번역·승인</li>
          <li><span>03</span> 게시</li>
        </ol>
      </aside>
      <section className="auth-card" aria-labelledby="login-title">
        <p className="eyebrow">ADMIN WORKSPACE</p>
        <h1 id="login-title">관리자 로그인</h1>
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
              placeholder="관리자 아이디"
            />
          </label>
          <label htmlFor="login-password">비밀번호</label>
          <div className="auth-password">
            <input
              id="login-password"
              placeholder="비밀번호를 입력해 주세요"
              name="password"
              type={visible ? "text" : "password"}
              autoComplete="current-password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              maxLength={128}
              required
              disabled={busy || loading}
            />
            <VisibilityToggle
              visible={visible}
              label="비밀번호"
              controls="login-password"
              onToggle={() => setVisible(!visible)}
            />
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
