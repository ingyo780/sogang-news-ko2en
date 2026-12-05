import type { ArticleCategory } from "../types";
import { categoryLabels, filterCategory } from "../utils/articleCategory";
import type { CategoryFilter } from "../utils/articleCategory";
export default function CategoryTabs({
  articles,
  value,
  onChange,
  disabled = false,
  asSelect = false,
}: {
  articles: { category?: ArticleCategory }[];
  value: CategoryFilter;
  onChange: (value: CategoryFilter) => void;
  disabled?: boolean;
  // 버튼 묶음 대신 드롭다운 하나로 표시 (번역·승인 화면)
  asSelect?: boolean;
}) {
  const filters: CategoryFilter[] = ["ALL", "NEWS", "PEOPLE", "RESEARCH"];
  if (
    articles.some(
      (article) => !article.category || article.category === "UNKNOWN",
    ) ||
    value === "UNKNOWN"
  )
    filters.push("UNKNOWN");
  const label = (category: CategoryFilter) =>
    `${category === "ALL" ? "전체" : categoryLabels[category]} (${
      filterCategory(articles, category).length
    })`;
  if (asSelect)
    return (
      <select
        className="category-select"
        aria-label="기사 분류"
        value={value}
        disabled={disabled}
        onChange={(event) => onChange(event.target.value as CategoryFilter)}
      >
        {filters.map((category) => (
          <option key={category} value={category}>
            {label(category)}
          </option>
        ))}
      </select>
    );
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
          {label(category)}
        </button>
      ))}
    </div>
  );
}
