import type { Article, ArticleContentBlock, ArticleSummary } from "../types";
import { mockArticles } from "../mocks/articles";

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
    };
  });
}

// 기사 하나 가져오기 (없으면 undefined)
export async function getArticle(id: string): Promise<Article | undefined> {
  return mockArticles.find((article) => article.id === id);
}
