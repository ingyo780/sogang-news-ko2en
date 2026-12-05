import type { ArticleStatus } from "../types";

export type CollectionWorkspace = {
  ids: string[];
  selectedIds: string[];
  origins: Record<string, "extracted" | "database">;
};
// 이번 세션의 작업 목록 (sessionStorage: 새로고침해도 유지, 탭을 닫으면 사라짐)
export const workspaceKey = "sogang.session.collection-workspace.v1";
// 마지막으로 쓰던 작업 목록 (localStorage: 재시작 후 복구 팝업에 사용)
export const lastWorkspaceKey = "sogang.collection-workspace.v1";

// 복구 팝업에서 '작업이 안 된 기사'로 세는 상태: 번역을 시작했지만 승인 전인 기사
export const unfinishedStatuses: readonly ArticleStatus[] = [
  "TRANSLATING",
  "TRANSLATION_FAILED",
  "NEEDS_CONFIRMATION",
  "IN_REVIEW",
  "REJECTED",
];

const isId = (value: unknown): value is string =>
  typeof value === "string" &&
  /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(value);
export function emptyWorkspace(): CollectionWorkspace {
  return { ids: [], selectedIds: [], origins: {} };
}
export function parseWorkspace(raw: string | null): CollectionWorkspace {
  try {
    const value = JSON.parse(raw ?? "null");
    const ids: string[] = Array.isArray(value?.ids)
      ? [...new Set<string>(value.ids.filter(isId))]
      : [];
    return {
      ids,
      selectedIds: Array.isArray(value?.selectedIds)
        ? value.selectedIds.filter(
            (id: unknown) => isId(id) && ids.includes(id),
          )
        : [],
      origins: Object.fromEntries(
        ids.map((id) => [
          id,
          value?.origins?.[id] === "extracted" ? "extracted" : "database",
        ]),
      ),
    };
  } catch {
    return emptyWorkspace();
  }
}
export function loadWorkspace(): CollectionWorkspace {
  try {
    return parseWorkspace(sessionStorage.getItem(workspaceKey));
  } catch {
    return emptyWorkspace();
  }
}
export function loadLastWorkspace(): CollectionWorkspace {
  try {
    return parseWorkspace(localStorage.getItem(lastWorkspaceKey));
  } catch {
    return emptyWorkspace();
  }
}
// includeLast가 false이면 재시작 복구용 목록(localStorage)은 건드리지 않는다.
export function persistWorkspace(
  value: CollectionWorkspace,
  includeLast: boolean,
): boolean {
  try {
    const raw = JSON.stringify(value);
    sessionStorage.setItem(workspaceKey, raw);
    if (includeLast) localStorage.setItem(lastWorkspaceKey, raw);
    return true;
  } catch {
    return false;
  }
}

// 지난 목록에서 '작업이 안 된 기사'만 남긴다. 순서·선택·출처는 그대로 유지한다.
export function unfinishedWorkspace(
  last: CollectionWorkspace,
  statuses: Record<string, ArticleStatus | undefined>,
): CollectionWorkspace {
  const ids = last.ids.filter((id) => {
    const status = statuses[id];
    return !!status && unfinishedStatuses.includes(status);
  });
  return {
    ids,
    selectedIds: last.selectedIds.filter((id) => ids.includes(id)),
    origins: Object.fromEntries(
      ids.map((id) => [id, last.origins[id] ?? "database"]),
    ),
  };
}

// 기간 수집 결과로 작업 목록을 교체한다. 수집된 기사는 모두 선택한다.
export function replacedWorkspace(
  articles: { id: string; collectionOrigin: "extracted" | "database" }[],
): CollectionWorkspace {
  const ids = [...new Set(articles.map((article) => article.id))];
  return {
    ids,
    selectedIds: ids,
    origins: Object.fromEntries(
      articles.map((article) => [article.id, article.collectionOrigin]),
    ),
  };
}
