import { useEffect, useState } from "react";
import { getActivity, getUsage, logout, updateAccount } from "../api/auth";
import type { Activity, Usage } from "../api/auth";
import { useAuth } from "../auth/useAuth";
import { asApiError } from "../utils/apiError";
import { endSession } from "../utils/sessionState";
import WorkspaceDialog from "./WorkspaceDialog";

const actions: Record<string, string> = {
  LOGIN: "로그인",
  LOGOUT: "로그아웃",
  ACCOUNT_UPDATED: "계정 정보 변경",
  ARTICLE_APPROVED: "기사 승인",
  PUBLICATION_REQUESTED: "게시 요청",
  AUTOMATIC_PUBLICATION_REQUESTED: "승인 생략 자동 게시 요청",
  AUTOMATIC_PUBLICATION_RESUMED: "자동 게시 재개",
  AUTOMATIC_PUBLICATION_CANCELLED: "자동 게시 취소",
};
const formatDate = (value: string) =>
  new Date(value).toLocaleString("ko-KR", { timeZone: "Asia/Seoul" });

export default function AccountDialog({ onClose }: { onClose: () => void }) {
  const { user, setUser } = useAuth();
  const [tab, setTab] = useState<"account" | "activity" | "usage">("account");
  const [username, setUsername] = useState(user?.username ?? "");
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  const [activity, setActivity] = useState<Activity[] | null>(null);
  const [usage, setUsage] = useState<Usage[] | null>(null);
  const [loadError, setLoadError] = useState("");
  const [retry, setRetry] = useState(0);
  const [signingOut, setSigningOut] = useState(false);
  const [logoutError, setLogoutError] = useState("");
  async function signOut() {
    if (signingOut) return;
    setSigningOut(true);
    setLogoutError("");
    try {
      await logout();
      // 다시 로그인하면 재시작으로 보고 작업 목록을 비운다.
      endSession();
      setUser(null);
    } catch (cause) {
      setLogoutError(asApiError(cause).message);
      setSigningOut(false);
    }
  }
  useEffect(() => {
    if (tab === "account") return;
    let active = true;
    const load =
      tab === "activity"
        ? getActivity().then((value) => {
            if (active) setActivity(value);
          })
        : getUsage().then((value) => {
            if (active) setUsage(value);
          });
    void load.catch((cause) => {
      if (active) setLoadError(asApiError(cause).message);
    });
    return () => {
      active = false;
    };
  }, [tab, retry]);
  return (
    <WorkspaceDialog
      title="관리자 계정"
      onClose={onClose}
      wide={tab !== "account"}
    >
      <div className="mode-switch" aria-label="계정 메뉴">
        {(
          [
            ["account", "계정 설정"],
            ["activity", "활동 기록"],
            ["usage", "API 사용 기록"],
          ] as const
        ).map(([value, label]) => (
          <button
            key={value}
            aria-pressed={tab === value}
            onClick={() => {
              setTab(value);
              setLoadError("");
            }}
          >
            {label}
          </button>
        ))}
      </div>
      {tab === "account" && (
        <form
          className="auth-form"
          onSubmit={async (event) => {
            event.preventDefault();
            if (busy) return;
            setError("");
            setSaved(false);
            if (newPassword !== confirmation) {
              setError("새 비밀번호가 일치하지 않습니다.");
              return;
            }
            setBusy(true);
            try {
              const result = await updateAccount(
                username,
                currentPassword,
                newPassword || undefined,
              );
              setUser(result.user);
              setCurrentPassword("");
              setNewPassword("");
              setConfirmation("");
              setSaved(true);
            } catch (cause) {
              setError(asApiError(cause).message);
            } finally {
              setBusy(false);
            }
          }}
        >
          <p className="hint">
            변경하려면 현재 비밀번호를 입력해 주세요. 저장하면 다른 기기의
            로그인은 해제됩니다.
          </p>
          <label>
            아이디
            <input
              name="username"
              autoComplete="username"
              autoCapitalize="none"
              spellCheck={false}
              pattern="[A-Za-z0-9_.\-]{3,64}"
              minLength={3}
              maxLength={64}
              value={username}
              onChange={(event) => setUsername(event.target.value)}
              required
              disabled={busy}
            />
          </label>
          <label>
            현재 비밀번호
            <input
              name="currentPassword"
              type="password"
              autoComplete="current-password"
              maxLength={128}
              value={currentPassword}
              onChange={(event) => setCurrentPassword(event.target.value)}
              required
              disabled={busy}
            />
          </label>
          <label>
            새 비밀번호
            <input
              name="newPassword"
              type="password"
              autoComplete="new-password"
              minLength={10}
              maxLength={128}
              value={newPassword}
              onChange={(event) => setNewPassword(event.target.value)}
              placeholder="변경할 때만 10자 이상 입력"
              disabled={busy}
            />
          </label>
          <label>
            새 비밀번호 확인
            <input
              name="confirmation"
              type="password"
              autoComplete="new-password"
              minLength={10}
              maxLength={128}
              value={confirmation}
              onChange={(event) => setConfirmation(event.target.value)}
              required={!!newPassword}
              disabled={busy}
            />
          </label>
          {error && (
            <p className="error" role="alert">
              {error}
            </p>
          )}
          {saved && <p role="status">계정 정보를 저장했습니다.</p>}
          <button className="auth-submit" type="submit" disabled={busy}>
            {busy ? "저장 중…" : "계정 정보 저장"}
          </button>
        </form>
      )}
      {tab !== "account" && loadError && (
        <p className="error" role="alert">
          {loadError}{" "}
          <button
            onClick={() => {
              setLoadError("");
              setRetry((value) => value + 1);
            }}
          >
            다시 시도
          </button>
        </p>
      )}
      {tab === "activity" && (
        <>
          <p className="hint">
            최근 활동 100건 · 한국 시간. 기록에는 실행 당시의 관리자 아이디가
            남습니다.
          </p>
          {activity === null && !loadError && (
            <p role="status">활동 기록을 불러오고 있습니다.</p>
          )}
          {activity?.length === 0 && <p>활동 기록이 없습니다.</p>}
          <ul className="account-history">
            {activity?.map((item) => (
              <li key={item.id}>
                <strong>{actions[item.action] ?? item.action}</strong>
                <span>
                  {item.actorUsername} · {formatDate(item.createdAt)}
                </span>
                {item.objectId && <small>대상: {item.objectId}</small>}
              </li>
            ))}
          </ul>
        </>
      )}
      {tab === "usage" && (
        <>
          <p className="hint">
            최근 API 응답 100건 · 한국 시간. 계정·키 식별자·모델별 토큰
            기록이며, 실제 청구 금액은 각 서비스에서 확인해 주세요.
          </p>
          {usage === null && !loadError && (
            <p role="status">API 사용 기록을 불러오고 있습니다.</p>
          )}
          {usage?.length === 0 && <p>API 사용 기록이 없습니다.</p>}
          <ul className="account-history">
            {usage?.map((item) => (
              <li key={item.id}>
                <strong>
                  {item.provider} · {item.model}
                </strong>
                <span>
                  {formatDate(item.createdAt)} · HTTP {item.httpStatus}
                </span>
                <small>키 식별자: {item.credentialId}</small>
                {item.articleId && <small>기사: {item.articleId}</small>}
                <small>
                  {Object.entries(item.tokens)
                    .map(
                      ([key, value]) =>
                        `${key}: ${value.toLocaleString("ko-KR")}`,
                    )
                    .join(" · ") || "제공된 토큰 정보 없음"}
                </small>
              </li>
            ))}
          </ul>
        </>
      )}
      <div className="account-logout">
        {logoutError && (
          <p className="error" role="alert">
            {logoutError}
          </p>
        )}
        <button
          type="button"
          disabled={signingOut || busy}
          onClick={() => void signOut()}
        >
          {signingOut ? "로그아웃 중…" : "로그아웃"}
        </button>
      </div>
    </WorkspaceDialog>
  );
}
