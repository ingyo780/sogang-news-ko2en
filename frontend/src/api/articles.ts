import type { Article, ArticleSummary } from "../types";
import { mockArticles } from "../mocks/articles";

// 기사 목록 가져오기 (본문 제외)
export async function getArticles(): Promise<ArticleSummary[]> {
  return mockArticles;
}

// 기사 하나 가져오기 (없으면 undefined)
export async function getArticle(id: string): Promise<Article | undefined> {
  return mockArticles.find((article) => article.id === id);
}