import { useCallback, useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { getCurrentUser } from "../api/auth";
import type { AdminUser } from "../api/auth";
import { invalidateAuthenticationRequests } from "../api/request";
import { asApiError } from "../utils/apiError";
import { AuthContext } from "./AuthContext";

export default function AuthProvider({ children }: { children: ReactNode }) {
  const [user, updateUser] = useState<AdminUser | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const generation = useRef(0);
  const setUser = useCallback((value: AdminUser | null) => {
    invalidateAuthenticationRequests();
    generation.current++;
    updateUser(value);
    setError("");
    setLoading(false);
  }, []);
  const refresh = useCallback(async () => {
    const current = ++generation.current;
    try {
      const result = await getCurrentUser();
      if (current === generation.current) {
        updateUser(result.user);
        setError("");
      }
    } catch (cause) {
      if (current === generation.current) {
        const problem = asApiError(cause);
        updateUser(null);
        setError(problem.status === 401 ? "" : problem.message);
      }
    } finally {
      if (current === generation.current) setLoading(false);
    }
  }, []);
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
      window.clearTimeout(initial);
      window.removeEventListener("sogang:auth-required", expired);
      window.removeEventListener("focus", check);
      window.removeEventListener("pageshow", check);
      window.clearInterval(timer);
    };
  }, [refresh, setUser]);
  return (
    <AuthContext value={{ user, loading, error, refresh, setUser }}>
      {children}
    </AuthContext>
  );
}
