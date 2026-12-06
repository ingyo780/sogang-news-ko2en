import type {
  Article,
  ArticleContentBlock,
  ArticleStatus,
  ArticleSummary,
  Publication,
  CollectedArticle,
  CollectionHistoryItem,
  ArticleCategory,
  CollectionBatch,
  CollectionBatchSummary,
} from "../types";
import { ApiError } from "../utils/apiError.ts";
import { request } from "./request.ts";

export interface TranslationConfiguration {
  configured: boolean;
  provider: TranslationProvider | null;
  model: string;
  credentialId: string | null;
  expiresAt: string | null;
  providers: {
    id: TranslationProvider;
    label: string;
    connected: boolean;
    credentialId: string | null;
    models: { id: string; label: string }[];
    expiresAt: string | null;
  }[];
}
export type TranslationProvider = "openai" | "gemini" | "claude";
export interface TranslationSnapshot {
  translationCredentialId?: string;
  translationModel?: string;
}
export function translationSnapshot(
  config: TranslationConfiguration | null,
): TranslationSnapshot {
  return config?.configured && config.credentialId
    ? {
        translationCredentialId: config.credentialId,
        translationModel: config.model,
      }
    : {};
}
export function isTranslationConnectionError(code: string) {
  return [
    "TRANSLATION_NOT_CONFIGURED",
    "TRANSLATION_CREDENTIAL_EXPIRED",
    "TRANSLATION_INVALID_KEY",
    "TRANSLATION_PERMISSION_DENIED",
    "TRANSLATION_QUOTA_EXCEEDED",
    "TRANSLATION_DAILY_QUOTA_EXCEEDED",
  ].includes(code);
}

export function shouldStopTranslationBatch(code: string) {
  return (
    isTranslationConnectionError(code) ||
    ["TRANSLATION_SERVICE_UNAVAILABLE", "TRANSLATION_RATE_LIMITED"].includes(
      code,
    )
  );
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
    sourceBoardId: article.sourceBoardId,
    category: article.category,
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
export function getCollectionHistory(
  query: {
    q?: string;
    // 상태 묶음 필터: 여러 상태를 쉼표로 이어 보낸다.
    statuses?: readonly ArticleStatus[];
    category?: ArticleCategory;
    after?: string;
    limit?: number;
  } = {},
): Promise<{ items: CollectionHistoryItem[]; nextCursor: string | null }> {
  const { statuses, ...rest } = query;
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(rest))
    if (value) params.set(key, String(value));
  if (statuses?.length) params.set("status", statuses.join(","));
  return request(`/api/collection/history?${params}`);
}
export interface BatchInput {
  requestId: string;
  startDate: string;
  endDate: string;
  categories?: ArticleCategory[];
  autoCollect?: boolean;
}
export function getCollectionBatches(): Promise<CollectionBatchSummary[]> {
  return request("/api/collection/batches");
}
export function createCollectionBatch(
  input: BatchInput,
): Promise<CollectionBatch> {
  return request("/api/collection/batches", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
}
export function getCollectionBatch(
  id: string,
  after?: string,
): Promise<CollectionBatch> {
  return request(
    `/api/collection/batches/${encodeURIComponent(id)}?${new URLSearchParams({ limit: "100", ...(after ? { after } : {}) })}`,
  );
}
export async function completeCollectionResults(
  first: CollectionBatch,
): Promise<CollectionBatch> {
  const items = [...first.items];
  let cursor = first.nextCursor;
  while (cursor) {
    const page = await getCollectionBatch(first.id, cursor);
    items.push(...page.items);
    cursor = page.nextCursor;
  }
  return { ...first, items, nextCursor: null };
}
export function controlCollectionBatch(
  id: string,
  action: "start" | "cancel" | "retry",
  options: { sourceIds?: string[]; textOnly?: boolean } = {},
): Promise<CollectionBatch> {
  return request(
    `/api/collection/batches/${encodeURIComponent(id)}/${action}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      ...(action !== "cancel"
        ? {
            body: JSON.stringify(
              action === "start"
                ? { sourceIds: options.sourceIds }
                : { textOnly: options.textOnly },
            ),
          }
        : {}),
    },
  );
}
export function updateArticleCategory(
  article: Article,
  category: ArticleCategory,
): Promise<Article> {
  return request(`/api/articles/${encodeURIComponent(article.id)}/category`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ category, expectedUpdatedAt: article.updatedAt }),
  });
}
export function updateSourceDate(
  article: Article,
  publishedAt: string,
): Promise<Article> {
  return request(
    `/api/articles/${encodeURIComponent(article.id)}/source-date`,
    {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        publishedAt,
        expectedUpdatedAt: article.updatedAt,
      }),
    },
  );
}
export async function collectArticle(
  url: string,
  textOnly = false,
): Promise<CollectedArticle> {
  const result = await request<
    Article & { collectionOrigin: CollectedArticle["collectionOrigin"] }
  >("/api/articles/collect", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(textOnly ? { url, textOnly } : { url }),
  });
  return {
    ...summarizeArticle(result),
    collectionOrigin: result.collectionOrigin,
  };
}
export async function getTranslationConfiguration(): Promise<TranslationConfiguration> {
  const config = await request<TranslationConfiguration>(
    "/api/translation/config",
  );
  if (!Array.isArray(config.providers))
    throw new ApiError(
      "TRANSLATION_SETTINGS_UNAVAILABLE",
      "실행 중인 백엔드를 최신 코드로 다시 시작해 주세요. 번역 API 설정을 불러올 수 없습니다.",
    );
  return config;
}
export function connectTranslation(
  provider: TranslationProvider,
  apiKey: string,
): Promise<TranslationConfiguration> {
  return request("/api/translation/credentials", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ provider, apiKey }),
  });
}
export function applyTranslationSettings(
  credentialId: string,
  model: string,
): Promise<TranslationConfiguration> {
  return request("/api/translation/config", {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ credentialId, model }),
  });
}
export function disconnectTranslation(
  provider: TranslationProvider,
): Promise<TranslationConfiguration> {
  return request(`/api/translation/credentials/${provider}`, {
    method: "DELETE",
  });
}
export function translateArticle(
  id: string,
  input: {
    instructions?: string;
    expectedUpdatedAt?: string;
  } & TranslationSnapshot = {},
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

export function createAutomaticPublication(input: {
  requestId: string;
  articleIds: string[];
  translationCredentialId?: string;
  translationModel?: string;
}): Promise<import("../types").AutomaticPublicationBatch> {
  return request("/api/automatic-publications", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
}
export function resumeAutomaticPublication(
  id: string,
): Promise<import("../types").AutomaticPublicationBatch> {
  return request(
    `/api/automatic-publications/${encodeURIComponent(id)}/resume`,
    { method: "POST" },
  );
}
export function cancelAutomaticPublication(
  id: string,
): Promise<import("../types").AutomaticPublicationBatch> {
  return request(
    `/api/automatic-publications/${encodeURIComponent(id)}/cancel`,
    { method: "POST" },
  );
}
export function getAutomaticPublication(
  id: string,
): Promise<import("../types").AutomaticPublicationBatch> {
  return request(`/api/automatic-publications/${encodeURIComponent(id)}`);
}

export interface AutomaticPublicationSummary {
  id: string;
  createdAt: string;
  articleIds: string[];
  completed: boolean;
}
export function getAutomaticPublications(): Promise<
  AutomaticPublicationSummary[]
> {
  return request("/api/automatic-publications");
}
