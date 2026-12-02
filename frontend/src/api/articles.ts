import type { Article, ArticleContentBlock, ArticleSummary } from "../types";
import { mockArticles } from "../mocks/articles";

// 썸네일: 기사에서 처음 나오는 사진의 주소
function getThumbnailUrl(article: Article): string | null {
  for (const block of article.contentBlocks) {
    if (block.type === "image") {
      const image = article.images.find((img) => img.id === block.imageId);
      return image ? image.url : null;
    }
  }
  return null;
}

// 기사 목록 가져오기: 블록·이미지는 제외하고 제목을 추출
export async function getArticles(): Promise<ArticleSummary[]> {
  return mockArticles.map((article) => {
    const titleBlocks = article.contentBlocks.filter(
      (block): block is Exclude<ArticleContentBlock, { type: "image" }> =>
        block.type === "title",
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
      titleKo: titleBlocks.map((block) => block.textKo).join("\n"),
      titleEn:
        titleBlocks.length > 0 &&
        titleBlocks.every((block) => block.textEn !== null)
          ? titleBlocks.map((block) => block.textEn).join("\n")
          : null,
      thumbnailUrl: getThumbnailUrl(article),
    };
  });
}

// 기사 하나 가져오기 (없으면 undefined)
export async function getArticle(id: string): Promise<Article | undefined> {
  return mockArticles.find((article) => article.id === id);
}

// 수집 화면에서는 목 데이터 대신 실제 백엔드를 호출한다.
export async function collectArticle(url: string): Promise<ArticleSummary> {
  let response: Response;
  try {
    response = await fetch("/api/articles/collect", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ url }),
    });
  } catch {
    throw new Error(
      "서버에 연결할 수 없습니다. 연결 상태를 확인하고 다시 시도해 주세요.",
    );
  }
  if (!response.ok) {
    const error: unknown = await response.json().catch(() => null);
    const message =
      error && typeof error === "object" && "message" in error
        ? error.message
        : null;
    throw new Error(
      typeof message === "string"
        ? message
        : "기사를 가져오지 못했습니다. 잠시 후 다시 시도해 주세요.",
    );
  }
  const article: Article = await response.json();
  return {
    id: article.id,
    sourceUrl: article.sourceUrl,
    authorName: article.authorName,
    publishedAt: article.publishedAt,
    createdAt: article.createdAt,
    updatedAt: article.updatedAt,
    status: article.status,
    publishedUrl: article.publishedUrl,
    titleKo:
      article.contentBlocks
        .filter(
          (block): block is Exclude<ArticleContentBlock, { type: "image" }> =>
            block.type === "title",
        )
        .map((block) => block.textKo)
        .join("\n") || "제목 없는 기사",
    titleEn: null,
    thumbnailUrl: getThumbnailUrl(article),
  };
}
