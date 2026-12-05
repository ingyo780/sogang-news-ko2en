import { request } from "./request.ts";

export interface AdminUser {
  id: string;
  username: string;
}
export interface Activity {
  id: string;
  actorUsername: string;
  action: string;
  objectId: string | null;
  createdAt: string;
  details: Record<string, unknown>;
}
export interface Usage {
  id: string;
  articleId: string | null;
  credentialId: string;
  provider: string;
  model: string;
  httpStatus: number;
  tokens: Record<string, number>;
  createdAt: string;
}
export const getCurrentUser = () =>
  request<{ user: AdminUser }>("/api/auth/me");
export const login = (username: string, password: string) =>
  request<{ user: AdminUser }>("/api/auth/login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ username, password }),
  });
export const logout = () =>
  request<{ ok: boolean }>("/api/auth/logout", { method: "POST" });
export const updateAccount = (
  username: string,
  currentPassword: string,
  newPassword?: string,
) =>
  request<{ user: AdminUser }>("/api/auth/account", {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      username,
      currentPassword,
      ...(newPassword ? { newPassword } : {}),
    }),
  });
export const getActivity = () => request<Activity[]>("/api/auth/activity");
export const getUsage = () => request<Usage[]>("/api/auth/usage");
