import { createContext } from "react";
import type { AdminUser } from "../api/auth";

export const AuthContext = createContext<{
  user: AdminUser | null;
  loading: boolean;
  // 서버가 시작 중이라 로그인 상태를 아직 확인하지 못함 (자동 재확인 중)
  waiting: boolean;
  error: string;
  refresh: () => Promise<void>;
  setUser: (user: AdminUser | null) => void;
} | null>(null);
