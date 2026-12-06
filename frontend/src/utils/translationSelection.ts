import type { ArticleStatus } from "../types";

export function translationWorkArticles<T extends { status: ArticleStatus }>(
  articles: T[],
  directArticle: boolean,
): T[] {
  if (directArticle) return articles;
  return articles.filter(
    ({ status }) =>
      !["PUBLISHING", "PUBLISHED", "UPLOAD_FAILED", "UPLOAD_UNKNOWN"].includes(
        status,
      ),
  );
}

const prefix = "sogang.translation-selection.";
// 수집 화면에서 마지막으로 '번역·승인 시작'한 선택 (이번 세션에만 유지)
const lastSelectionKey = "sogang.session.translation-selection.last.v1";
const isUuid = (value: unknown): value is string =>
  typeof value === "string" &&
  /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(value);
export function saveTranslationSelection(
  ids: string[],
  settings: {
    translationCredentialId?: string;
    translationModel?: string;
  } = {},
): string {
  const id = crypto.randomUUID();
  sessionStorage.setItem(prefix + id, JSON.stringify([...new Set(ids)]));
  sessionStorage.setItem(prefix + id + ".settings", JSON.stringify(settings));
  sessionStorage.setItem(lastSelectionKey, id);
  return id;
}
// 작업 목록을 모두 게시하면 번역 목록을 비운다 (메뉴로 열면 빈 화면).
export function clearLastTranslationSelection() {
  try {
    const last = sessionStorage.getItem(lastSelectionKey);
    if (isUuid(last)) {
      sessionStorage.removeItem(prefix + last);
      sessionStorage.removeItem(prefix + last + ".settings");
    }
    sessionStorage.removeItem(lastSelectionKey);
  } catch {
    // sessionStorage를 쓸 수 없으면 비울 것도 없다.
  }
}
// 상단 메뉴처럼 기사 지정 없이 번역·승인 화면을 열면 마지막 선택을 보여준다.
export function withLastTranslationSelection(
  params: URLSearchParams,
): URLSearchParams {
  if (params.has("selection") || params.has("ids")) return params;
  try {
    const last = sessionStorage.getItem(lastSelectionKey);
    return isUuid(last) ? new URLSearchParams({ selection: last }) : params;
  } catch {
    return params;
  }
}
export function readTranslationSettings(params: URLSearchParams): {
  translationCredentialId?: string;
  translationModel?: string;
} {
  try {
    const value = params.has("selection")
      ? JSON.parse(
          sessionStorage.getItem(
            prefix + params.get("selection") + ".settings",
          ) ?? "{}",
        )
      : {
          translationCredentialId: params.get("credential"),
          translationModel: params.get("model"),
        };
    return typeof value.translationCredentialId === "string" &&
      /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(
        value.translationCredentialId,
      ) &&
      typeof value.translationModel === "string" &&
      /^[a-zA-Z0-9._-]{1,100}$/.test(value.translationModel)
      ? {
          translationCredentialId: value.translationCredentialId,
          translationModel: value.translationModel,
        }
      : {};
  } catch {
    return {};
  }
}
export function readTranslationSelection(params: URLSearchParams): string[] {
  try {
    const selected: unknown = params.has("selection")
      ? JSON.parse(
          sessionStorage.getItem(prefix + params.get("selection")) ?? "[]",
        )
      : (params.get("ids") ?? "").split(",");
    return Array.isArray(selected)
      ? [
          ...new Set(
            selected.filter(
              (value): value is string =>
                typeof value === "string" &&
                /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(value),
            ),
          ),
        ]
      : [];
  } catch {
    return [];
  }
}

export async function mapConcurrent<T, R>(
  values: T[],
  callback: (value: T) => Promise<R>,
  concurrency = 6,
): Promise<PromiseSettledResult<R>[]> {
  const results: PromiseSettledResult<R>[] = new Array(values.length);
  let index = 0;
  await Promise.all(
    Array.from({ length: Math.min(concurrency, values.length) }, async () => {
      while (index < values.length) {
        const current = index++;
        try {
          results[current] = {
            status: "fulfilled",
            value: await callback(values[current]),
          };
        } catch (reason) {
          results[current] = { status: "rejected", reason };
        }
      }
    }),
  );
  return results;
}
