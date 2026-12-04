import type {
  Article,
  ArticleContentBlock,
  ArticleStatus,
  ArticleSummary,
  Publication,
  CollectedArticle,
} from "../types";

export interface TranslationConfiguration {
  configured: boolean;
  model: string;
}

async function request<T>(path: string, options?: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(path, options);
  } catch {
    throw new Error("서버에 연결할 수 없습니다. 연결 상태를 확인해 주세요.");
  }
  const body: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const message =
      body && typeof body === "object" && "message" in body
        ? body.message
        : null;
    throw new Error(
      typeof message === "string"
        ? message
        : Array.isArray(message)
          ? message.filter((item) => typeof item === "string").join(" ")
          : "요청을 처리하지 못했습니다. 잠시 후 다시 시도해 주세요.",
    );
  }
  if (body === null) throw new Error("서버 응답 형식이 올바르지 않습니다.");
  return body as T;
}

export function summarizeArticle(article: Article): ArticleSummary {
  const titles = article.contentBlocks.filter(
    (block): block is Exclude<ArticleContentBlock, { type: "image" }> =>
      block.type === "title",
  );
  const firstImage = article.contentBlocks.find(
    (block) => block.type === "image",
  );
  return {
    id: article.id,
    sourceUrl: article.sourceUrl,
    authorName: article.authorName,
    publishedAt: article.publishedAt,
    createdAt: article.createdAt,
    updatedAt: article.updatedAt,
    status: article.status,
    publishedUrl: article.publishedUrl,
    contentVersion: article.contentVersion,
    reviewedVersion: article.reviewedVersion,
    reviewedAt: article.reviewedAt,
    translationInstructions: article.translationInstructions,
    titleKo: titles.map((block) => block.textKo).join("\n") || "제목 없는 기사",
    titleEn:
      titles.length && titles.every((block) => block.textEn !== null)
        ? titles.map((block) => block.textEn).join("\n")
        : null,
    thumbnailUrl:
      firstImage?.type === "image"
        ? (article.images.find((image) => image.id === firstImage.imageId)
            ?.url ?? null)
        : null,
  };
}

export async function getArticles(
  status?: ArticleStatus,
): Promise<ArticleSummary[]> {
  const items: ArticleSummary[] = [];
  let after: string | null = null;
  do {
    const query = new URLSearchParams({ limit: "100" });
    if (status) query.set("status", status);
    if (after) query.set("after", after);
    const page: { items: ArticleSummary[]; nextCursor: string | null } =
      await request(`/api/articles?${query}`);
    items.push(...page.items);
    after = page.nextCursor;
  } while (after);
  return items;
}
export function getArticle(id: string): Promise<Article> {
  return request(`/api/articles/${encodeURIComponent(id)}`);
}
export async function collectArticle(url: string): Promise<CollectedArticle> {
  const result = await request<
    Article & { collectionOrigin: CollectedArticle["collectionOrigin"] }
  >("/api/articles/collect", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ url }),
  });
  return {
    ...summarizeArticle(result),
    collectionOrigin: result.collectionOrigin,
  };
}
export function getTranslationConfiguration(): Promise<TranslationConfiguration> {
  return request("/api/translation/config");
}
export function translateArticle(
  id: string,
  input: { instructions?: string; expectedUpdatedAt?: string } = {},
): Promise<Article> {
  return request(`/api/articles/${encodeURIComponent(id)}/translate`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
}

export interface ReviewEdits {
  blocks: { id: string; textEn: string }[];
  captions: { imageId: string; captionEn: string }[];
  resolvedIssues?: string[]; // 확인 완료한 확인 필요 항목 ID 전체
  entityEdits?: { id: string; textEn: string }[];
}

export function saveReviewDraft(
  article: Article,
  edits: ReviewEdits,
): Promise<Article> {
  return request(`/api/articles/${encodeURIComponent(article.id)}/draft`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ expectedUpdatedAt: article.updatedAt, ...edits }),
  });
}

export function approveArticle(
  article: Article,
  edits?: ReviewEdits,
): Promise<Article> {
  return request(`/api/articles/${encodeURIComponent(article.id)}/approve`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ expectedUpdatedAt: article.updatedAt, ...edits }),
  });
}

export function publishArticle(id: string): Promise<Publication> {
  return request(`/api/articles/${encodeURIComponent(id)}/publish`, {
    method: "POST",
  });
}
export function getPublication(id: string): Promise<Publication> {
  return request(`/api/articles/${encodeURIComponent(id)}/publication`);
}
export function reconcilePublication(id: string): Promise<Publication> {
  return request(
    `/api/articles/${encodeURIComponent(id)}/publication/reconcile`,
    { method: "POST" },
  );
}
