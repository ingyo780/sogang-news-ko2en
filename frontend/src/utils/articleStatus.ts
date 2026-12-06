import type { ArticleStatus, ArticleSummary, Publication } from "../types";

export const statusLabel: Record<ArticleStatus, string> = {
  COLLECTED: "수집 완료",
  TRANSLATING: "번역 중",
  TRANSLATION_FAILED: "번역 실패",
  NEEDS_CONFIRMATION: "확인 필요",
  IN_REVIEW: "번역 완료",
  APPROVED: "승인 완료",
  REJECTED: "재번역 필요",
  PUBLISHING: "게시 중",
  PUBLISHED: "게시 완료",
  UPLOAD_FAILED: "게시 실패",
  UPLOAD_UNKNOWN: "게시 결과 확인 필요",
};

// 수집 이력 상태 필터와 작업 목록 라벨에 쓰는 상태 묶음.
// 잠깐 지나가는 '번역 중'·'게시 중'은 어느 묶음에도 넣지 않는다 (필터 '전체'에서만 보임).
export const statusGroups = [
  { id: "collected", label: "수집 완료", statuses: ["COLLECTED"] },
  {
    id: "translation-failed",
    label: "번역 실패",
    statuses: ["TRANSLATION_FAILED"],
  },
  {
    id: "translated",
    label: "번역 완료",
    statuses: ["IN_REVIEW", "NEEDS_CONFIRMATION", "REJECTED"],
  },
  { id: "approved", label: "승인 완료", statuses: ["APPROVED"] },
  { id: "published", label: "게시 완료", statuses: ["PUBLISHED"] },
  {
    id: "upload-failed",
    label: "게시 실패",
    statuses: ["UPLOAD_FAILED", "UPLOAD_UNKNOWN"],
  },
] as const satisfies readonly {
  id: string;
  label: string;
  statuses: readonly ArticleStatus[];
}[];

export type StatusGroupId = (typeof statusGroups)[number]["id"];

export function statusGroupOf(status: ArticleStatus) {
  return statusGroups.find((group) =>
    (group.statuses as readonly ArticleStatus[]).includes(status),
  );
}

export function formatDate(value: string | null): string {
  return value
    ? new Date(value).toLocaleString("ko-KR", { timeZone: "Asia/Seoul" })
    : "—";
}

export type PublicationOrder = "latest" | "source";

export function sortPublishedArticles<
  T extends Pick<ArticleSummary, "id" | "publishedAt" | "updatedAt">,
>(
  articles: readonly T[],
  jobs: Record<string, Pick<Publication, "completedAt">>,
  order: PublicationOrder,
): T[] {
  const timestamp = (value?: string | null) => Date.parse(value ?? "") || 0;
  const completionTime = (article: T) =>
    timestamp(jobs[article.id]?.completedAt) || timestamp(article.updatedAt);
  return [...articles].sort((a, b) => {
    const sourceOrder =
      order === "source"
        ? timestamp(b.publishedAt) - timestamp(a.publishedAt)
        : 0;
    return sourceOrder || completionTime(b) - completionTime(a);
  });
}
