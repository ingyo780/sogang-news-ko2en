import type { ArticleCategory } from "../types";
export const categoryLabels: Record<ArticleCategory, string> = {
  NEWS: "서강 뉴스",
  PEOPLE: "서강 피플",
  RESEARCH: "연구 성과",
  UNKNOWN: "분류 확인 필요",
};
export const knownCategories: ArticleCategory[] = [
  "NEWS",
  "PEOPLE",
  "RESEARCH",
];
export type CategoryFilter = ArticleCategory | "ALL";
export function filterCategory<T extends { category?: ArticleCategory }>(
  articles: T[],
  category: CategoryFilter,
): T[] {
  return category === "ALL"
    ? articles
    : articles.filter(
        (article) => (article.category ?? "UNKNOWN") === category,
      );
}
