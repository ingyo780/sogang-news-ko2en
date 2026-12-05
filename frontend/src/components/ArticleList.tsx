import { useEffect, useRef, useState } from "react";
import type { CollectedArticle } from "../types";
import { statusGroupOf } from "../utils/articleStatus";
import { categoryLabels } from "../utils/articleCategory";

interface Props {
  articles: CollectedArticle[];
  selectedUrls: string[];
  highlightedId: string | null;
  onToggle: (url: string) => void;
}

function registeredDate(value: string | null) {
  if (!value) return "등록일 정보 없음";
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? "등록일 정보 없음"
    : new Intl.DateTimeFormat("ko-KR", {
        timeZone: "Asia/Seoul",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
      }).format(date);
}

function Thumbnail({ url }: { url: string | null }) {
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  return url && failedUrl !== url ? (
    <img
      className="thumbnail"
      src={url}
      alt=""
      onError={() => setFailedUrl(url)}
    />
  ) : (
    <span className="thumbnail thumbnail-placeholder">이미지 없음</span>
  );
}

// 작업 목록에는 번역 완료(회색)·승인 완료(초록)·게시 완료(파랑) 라벨만 보여준다.
const labeledGroups = ["translated", "approved", "published"];

function StateBadge({ status }: { status: CollectedArticle["status"] }) {
  const group = statusGroupOf(status);
  if (!group || !labeledGroups.includes(group.id)) return null;
  return <span className={`state-badge ${group.id}`}>{group.label}</span>;
}

export default function ArticleList({
  articles,
  selectedUrls,
  highlightedId,
  onToggle,
}: Props) {
  const highlightedRow = useRef<HTMLLIElement>(null);
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!highlightedRow.current || !list.current) return;
    const rowBounds = highlightedRow.current.getBoundingClientRect();
    const listBounds = list.current.getBoundingClientRect();
    if (rowBounds.top < listBounds.top) {
      list.current.scrollTop += rowBounds.top - listBounds.top;
    } else if (rowBounds.bottom > listBounds.bottom) {
      list.current.scrollTop += rowBounds.bottom - listBounds.bottom;
    }
  }, [highlightedId]);

  return (
    <>
      <h3>
        현재 작업 목록{" "}
        <span className="hint">
          {articles.length}건 · 선택{" "}
          {
            articles.filter((article) =>
              selectedUrls.includes(article.sourceUrl),
            ).length
          }
          건
        </span>
      </h3>
      <div ref={list} className="article-list" aria-label="수집한 기사 목록">
        {!articles.length && (
          <p className="empty-state">
            URL 또는 기간으로 기사를 가져오세요.
            <br />
            <span className="hint">
              수집 이력에서도 저장 기사를 추가할 수 있습니다.
            </span>
          </p>
        )}
        <ul>
          {articles.map((article) => (
            <li
              key={article.id}
              ref={article.id === highlightedId ? highlightedRow : undefined}
              className={`article-row${selectedUrls.includes(article.sourceUrl) ? " selected" : ""}${article.id === highlightedId ? " highlighted" : ""}`}
            >
              {/* 박스 전체를 눌러 선택한다. 체크박스는 키보드·화면낭독기용으로만 남겨 숨긴다. */}
              <label>
                <input
                  className="visually-hidden"
                  type="checkbox"
                  checked={selectedUrls.includes(article.sourceUrl)}
                  onChange={() => onToggle(article.sourceUrl)}
                  aria-label={`${article.titleKo} 선택`}
                />
                <Thumbnail url={article.thumbnailUrl} />
                <span className="article-info">
                  <span className="article-title" title={article.titleKo}>
                    {article.titleKo}
                  </span>
                  <span className="hint">
                    원문 등록일: {registeredDate(article.publishedAt)}
                  </span>
                  <span className="collection-badges">
                    <span className="category-badge">
                      {categoryLabels[article.category ?? "UNKNOWN"]}
                    </span>
                    <StateBadge status={article.status} />
                  </span>
                </span>
              </label>
            </li>
          ))}
        </ul>
      </div>
    </>
  );
}
