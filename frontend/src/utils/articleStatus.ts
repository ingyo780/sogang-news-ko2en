import type { ArticleStatus } from "../types";

export const statusLabel: Record<ArticleStatus, string> = {
  COLLECTED: "수집 완료",
  TRANSLATING: "번역 중",
  TRANSLATION_FAILED: "번역 실패",
  NEEDS_CONFIRMATION: "확인 필요",
  IN_REVIEW: "검증 대기",
  APPROVED: "검증 완료",
  REJECTED: "재번역 필요",
  PUBLISHING: "게시 중",
  PUBLISHED: "게시 완료",
  UPLOAD_FAILED: "게시 실패",
  UPLOAD_UNKNOWN: "게시 결과 확인 필요",
};

export function formatDate(value: string | null): string {
  return value
    ? new Date(value).toLocaleString("ko-KR", { timeZone: "Asia/Seoul" })
    : "—";
}
