import type { ArticleCategory } from "../types";
import { categoryLabels, filterCategory } from "../utils/articleCategory";
import type { CategoryFilter } from "../utils/articleCategory";
export default function CategoryTabs({
  articles,
  value,
  onChange,
  disabled = false,
}: {
  articles: { category?: ArticleCategory }[];
  value: CategoryFilter;
  onChange: (value: CategoryFilter) => void;
  disabled?: boolean;
}) {
  const filters: CategoryFilter[] = ["ALL", "NEWS", "PEOPLE", "RESEARCH"];
  if (
    articles.some(
      (article) => !article.category || article.category === "UNKNOWN",
    ) ||
    value === "UNKNOWN"
  )
    filters.push("UNKNOWN");
  return (
    <div className="category-tabs" role="group" aria-label="기사 분류">
      {filters.map((category) => (
        <button
          type="button"
          key={category}
          aria-pressed={value === category}
          disabled={disabled}
          onClick={() => onChange(category)}
        >
          {category === "ALL" ? "전체" : categoryLabels[category]} (
          {filterCategory(articles, category).length})
        </button>
      ))}
    </div>
  );
}
