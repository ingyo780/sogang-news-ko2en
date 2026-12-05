import { createContext } from "react";
import type { AdminUser } from "../api/auth";

export const AuthContext = createContext<{
  user: AdminUser | null;
  loading: boolean;
  error: string;
  refresh: () => Promise<void>;
  setUser: (user: AdminUser | null) => void;
} | null>(null);
