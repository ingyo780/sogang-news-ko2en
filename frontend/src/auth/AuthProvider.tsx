import { useCallback, useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { getCurrentUser } from "../api/auth";
import type { AdminUser } from "../api/auth";
import { invalidateAuthenticationRequests } from "../api/request";
import { asApiError } from "../utils/apiError";
import { authRetryDelay, classifyAuthFailure } from "./authFailure";
import { AuthContext } from "./AuthContext";

export default function AuthProvider({ children }: { children: ReactNode }) {
  const [user, updateUser] = useState<AdminUser | null>(null);
  const [loading, setLoading] = useState(true);
  const [waiting, setWaiting] = useState(false);
  const [error, setError] = useState("");
  const generation = useRef(0);
  const signedIn = useRef(false);
  const retry = useRef<{ timer?: number; attempt: number; since?: number }>({
    attempt: 0,
  });
  const stopRetry = useCallback(() => {
    window.clearTimeout(retry.current.timer);
    retry.current = { attempt: 0 };
  }, []);
  const setUser = useCallback(
    (value: AdminUser | null) => {
      invalidateAuthenticationRequests();
      generation.current++;
      stopRetry();
      signedIn.current = !!value;
      updateUser(value);
      setError("");
      setWaiting(false);
      setLoading(false);
    },
    [stopRetry],
  );
  const refresh = useCallback(
    async function check(): Promise<void> {
      const current = ++generation.current;
      window.clearTimeout(retry.current.timer);
      try {
        const result = await getCurrentUser();
        if (current !== generation.current) return;
        stopRetry();
        signedIn.current = true;
        updateUser(result.user);
        setError("");
        setWaiting(false);
      } catch (cause) {
        if (current !== generation.current) return;
        const problem = asApiError(cause);
        const state = retry.current;
        state.since ??= Date.now();
        const outcome = classifyAuthFailure(
          problem,
          signedIn.current,
          Date.now() - state.since,
        );
        if (outcome === "keep") {
          stopRetry();
          return;
        }
        if (outcome === "signed-out") {
          stopRetry();
          signedIn.current = false;
          updateUser(null);
          setError("");
          setWaiting(false);
          return;
        }
        // 서버가 응답할 때까지 자동으로 다시 확인한다.
        setWaiting(outcome === "wait");
        setError(outcome === "error" ? problem.message : "");
        state.timer = window.setTimeout(
          () => void check(),
          authRetryDelay(state.attempt++),
        );
      } finally {
        if (current === generation.current) setLoading(false);
      }
    },
    [stopRetry],
  );
  useEffect(() => {
    const expired = () => setUser(null);
    const check = () => {
      void refresh();
    };
    const initial = window.setTimeout(check, 0);
    const invalidate = () => {
      generation.current++;
    };
    window.addEventListener("sogang:auth-required", expired);
    window.addEventListener("focus", check);
    window.addEventListener("pageshow", check);
    const timer = window.setInterval(check, 60000);
    return () => {
      invalidate();
      stopRetry();
      window.clearTimeout(initial);
      window.removeEventListener("sogang:auth-required", expired);
      window.removeEventListener("focus", check);
      window.removeEventListener("pageshow", check);
      window.clearInterval(timer);
    };
  }, [refresh, setUser, stopRetry]);
  return (
    <AuthContext value={{ user, loading, waiting, error, refresh, setUser }}>
      {children}
    </AuthContext>
  );
}
