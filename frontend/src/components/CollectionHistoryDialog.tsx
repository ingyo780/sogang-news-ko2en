import { useEffect, useRef, useState } from "react";
import WorkspaceDialog from "./WorkspaceDialog";
import ErrorNotice from "./ErrorNotice";
import { getCollectionHistory } from "../api/articles";
import type {
  ArticleCategory,
  CollectionHistoryItem,
  CollectedArticle,
} from "../types";
import {
  formatDate,
  statusGroups,
  statusLabel,
  type StatusGroupId,
} from "../utils/articleStatus";
import { asApiError, ApiError } from "../utils/apiError";
import { categoryLabels } from "../utils/articleCategory";

export default function CollectionHistoryDialog({
  existingIds,
  onAdd,
  onClose,
}: {
  existingIds: string[];
  onAdd: (articles: CollectedArticle[]) => void;
  onClose: () => void;
}) {
  const [q, setQ] = useState("");
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState<StatusGroupId | "">("");
  const statuses = statusGroups.find((group) => group.id === status)?.statuses;
  const [category, setCategory] = useState<ArticleCategory | "">("");
  const [items, setItems] = useState<CollectionHistoryItem[]>([]);
  const [selected, setSelected] = useState<Record<string, CollectedArticle>>(
    {},
  );
  const [after, setAfter] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<ApiError | null>(null);
  const [reload, setReload] = useState(0);
  const generation = useRef(0);
  useEffect(() => {
    const timer = window.setTimeout(() => setSearch(q.trim()), 250);
    return () => window.clearTimeout(timer);
  }, [q]);
  useEffect(() => {
    const current = ++generation.current;
    let active = true;
    Promise.resolve()
      .then(() => {
        if (active) setLoading(true);
        return getCollectionHistory({
          q: search,
          statuses,
          category: category || undefined,
        });
      })
      .then((page) => {
        if (active && generation.current === current) {
          setItems(page.items);
          setAfter(page.nextCursor);
          setError(null);
        }
      })
      .catch((error) => {
        if (active) setError(asApiError(error));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [search, statuses, category, reload]);
  async function more() {
    if (!after || loading) return;
    const current = generation.current;
    setLoading(true);
    try {
      const page = await getCollectionHistory({
        q: search,
        statuses,
        category: category || undefined,
        after,
      });
      if (generation.current === current) {
        setItems((old) => [
          ...new Map(
            [...old, ...page.items].map((item) => [item.article.id, item]),
          ).values(),
        ]);
        setAfter(page.nextCursor);
        setError(null);
      }
    } catch (error) {
      if (generation.current === current) setError(asApiError(error));
    } finally {
      if (generation.current === current) setLoading(false);
    }
  }
  const choices = Object.values(selected).filter(
    (article) => !existingIds.includes(article.id),
  );
  const selectable = items.filter(
    (item) => !existingIds.includes(item.article.id),
  );
  function selectAll() {
    setSelected((old) => {
      const next = { ...old };
      for (const { article } of selectable)
        next[article.id] = { ...article, collectionOrigin: "database" };
      return next;
    });
  }
  return (
    <WorkspaceDialog title="수집 이력" wide onClose={onClose}>
      <p className="hint">
        최근 가져온 순서입니다. 저장된 번역·검토 상태를 유지하며 작업 목록에
        추가합니다.
      </p>
      <div className="history-filters">
        <label>
          기사 분류
          <select
            value={category}
            onChange={(event) => {
              setLoading(true);
              setCategory(event.target.value as ArticleCategory | "");
            }}
          >
            <option value="">전체</option>
            {Object.entries(categoryLabels).map(([value, label]) => (
              <option value={value} key={value}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <label>
          제목·URL 검색
          <input
            value={q}
            onChange={(event) => {
              setQ(event.target.value);
            }}
          />
        </label>
        <label>
          기사 상태
          <select
            value={status}
            onChange={(event) => {
              setLoading(true);
              setStatus(event.target.value as StatusGroupId | "");
            }}
          >
            <option value="">전체</option>
            {statusGroups.map((group) => (
              <option key={group.id} value={group.id}>
                {group.label}
              </option>
            ))}
          </select>
        </label>
      </div>
      {error && (
        <ErrorNotice
          error={error}
          context="history"
          onRefresh={() => {
            setLoading(true);
            setReload((value) => value + 1);
          }}
        />
      )}
      <div className="history-actions">
        {after && (
          <button disabled={loading} onClick={more}>
            더 보기
          </button>
        )}
        <button
          disabled={loading || !selectable.length}
          title="현재 불러온 기사 중 작업 목록에 없는 기사를 모두 선택합니다."
          onClick={selectAll}
        >
          전체 선택
        </button>
        <button
          className="primary-button"
          disabled={!choices.length || loading}
          onClick={() => onAdd(choices)}
        >
          작업 목록에 추가 ({choices.length}건)
        </button>
      </div>
      <ul className="history-list">
        {items.map((item) => {
          const article = item.article;
          const already = existingIds.includes(article.id);
          return (
            <li key={article.id}>
              <label className="history-choice">
                <input
                  type="checkbox"
                  aria-label={`${article.titleKo} 이력 선택`}
                  disabled={already}
                  checked={already || !!selected[article.id]}
                  onChange={(event) =>
                    setSelected((old) => {
                      const next = { ...old };
                      if (event.target.checked)
                        next[article.id] = {
                          ...article,
                          collectionOrigin: "database",
                        };
                      else delete next[article.id];
                      return next;
                    })
                  }
                />
                <span>
                  <strong>{article.titleKo}</strong>
                  <span className="history-meta">
                    {categoryLabels[article.category ?? "UNKNOWN"]} ·{" "}
                    {statusLabel[article.status]} · 원문 게시일:{" "}
                    {formatDate(article.publishedAt)}
                    <br />
                    최초 수집: {formatDate(item.firstCollectedAt)} ·{" "}
                    {item.lastCollectedAt
                      ? `최근 가져오기: ${formatDate(item.lastCollectedAt)}`
                      : "최근 가져오기 기록 없음"}{" "}
                    ·{" "}
                    {item.collectionOrigin === "legacy"
                      ? "이전 저장 기사"
                      : item.collectionOrigin === "database"
                        ? "DB에서 재사용"
                        : "새로 추출"}
                  </span>
                  {already && (
                    <span className="check-complete">작업 목록에 있음</span>
                  )}
                </span>
              </label>
              <a href={article.sourceUrl} target="_blank" rel="noreferrer">
                원문
              </a>
            </li>
          );
        })}
      </ul>
      {!loading && !items.length && !error && (
        <p className="empty-state">조건에 맞는 수집 이력이 없습니다.</p>
      )}
      {loading && <p role="status">이력을 불러오는 중…</p>}
    </WorkspaceDialog>
  );
}
