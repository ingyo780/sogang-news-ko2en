import { useCallback, useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import { collectArticle, getArticle, summarizeArticle } from "../api/articles";
import CollectionHistoryDialog from "../components/CollectionHistoryDialog";
import ErrorNotice from "../components/ErrorNotice";
import { ApiError, asApiError } from "../utils/apiError";
import { loadWorkspace, persistWorkspace } from "../utils/collectionWorkspace";
import ArticleList from "../components/ArticleList";
import TranslationPanel from "../components/TranslationPanel";
import PeriodCollectionPanel from "../components/PeriodCollectionPanel";
import CategoryTabs from "../components/CategoryTabs";
import { filterCategory } from "../utils/articleCategory";
import type { CategoryFilter } from "../utils/articleCategory";
import type { CollectedArticle } from "../types";
import { normalizeArticleUrl } from "../utils/articleUrl";
import { mapConcurrent } from "../utils/translationSelection";

function MainPage() {
  const [mode, setMode] = useState<"url" | "period">(() => {
    try {
      return localStorage.getItem("sogang.collection-mode.v1") === "period"
        ? "period"
        : "url";
    } catch {
      return "url";
    }
  });
  const [url, setUrl] = useState("");
  const [category, setCategory] = useState<CategoryFilter>("ALL");
  const [workspace, setWorkspace] = useState(loadWorkspace);
  const [records, setRecords] = useState<Record<string, CollectedArticle>>({});
  const [historyOpen, setHistoryOpen] = useState(false);
  const [restoring, setRestoring] = useState(!!workspace.ids.length);
  const [restoreTick, setRestoreTick] = useState(0);
  const [storageFailed, setStorageFailed] = useState(false);
  const [loading, setLoading] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState<ApiError | null>(null);
  const [errorContext, setErrorContext] = useState<"collection" | "history">(
    "collection",
  );
  const [highlightedId, setHighlightedId] = useState<string | null>(null);
  const collecting = useRef(false);
  const articles = workspace.ids.flatMap((id) =>
    records[id] ? [records[id]] : [],
  );
  const selectedUrls = articles
    .filter((article) => workspace.selectedIds.includes(article.id))
    .map((article) => article.sourceUrl);
  const visibleArticles = filterCategory(articles, category);
  useEffect(() => {
    try {
      localStorage.setItem("sogang.collection-mode.v1", mode);
    } catch {
      /* Server-side history remains available. */
    }
  }, [mode]);
  useEffect(() => {
    const saved = persistWorkspace(workspace);
    queueMicrotask(() => setStorageFailed(!saved));
  }, [workspace]);
  useEffect(() => {
    let active = true;
    if (!workspace.ids.length) {
      queueMicrotask(() => {
        if (active) setRestoring(false);
      });
      return () => {
        active = false;
      };
    }
    mapConcurrent(workspace.ids, getArticle).then((results) => {
      if (!active) return;
      const loaded: Record<string, CollectedArticle> = {};
      const missing: string[] = [];
      let failure: ApiError | null = null;
      results.forEach((result, index) => {
        const id = workspace.ids[index];
        if (result.status === "fulfilled")
          loaded[id] = {
            ...summarizeArticle(result.value),
            collectionOrigin: workspace.origins[id] ?? "database",
          };
        else if (asApiError(result.reason).status === 404) missing.push(id);
        else failure = asApiError(result.reason);
      });
      setRecords((old) => ({ ...old, ...loaded }));
      if (missing.length)
        setWorkspace((old) => ({
          ...old,
          ids: old.ids.filter((id) => !missing.includes(id)),
          selectedIds: old.selectedIds.filter((id) => !missing.includes(id)),
        }));
      setError(failure);
      if (failure) setErrorContext("history");
      setRestoring(false);
    });
    return () => {
      active = false;
    };
  }, [workspace.ids, workspace.origins, restoreTick]);

  const addToWorkspace = useCallback((values: CollectedArticle[]) => {
    if (!values.length) return;
    setRecords((old) => ({
      ...old,
      ...Object.fromEntries(values.map((article) => [article.id, article])),
    }));
    setWorkspace((old) => ({
      ...old,
      ids: [...new Set([...old.ids, ...values.map((article) => article.id)])],
      selectedIds: [
        ...new Set([
          ...old.selectedIds,
          ...values.map((article) => article.id),
        ]),
      ],
      origins: {
        ...old.origins,
        ...Object.fromEntries(
          values.map((article) => [article.id, article.collectionOrigin]),
        ),
      },
    }));
  }, []);

  async function handleCollect(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (collecting.current || mode !== "url") return;
    setError(null);
    setErrorContext("collection");
    setNotice("");
    setHighlightedId(null);
    let normalized: string;
    try {
      normalized = normalizeArticleUrl(url);
    } catch (error) {
      setError(new ApiError("INVALID_ARTICLE_URL", (error as Error).message));
      return;
    }
    const existing = articles.find(
      (article) => article.sourceUrl === normalized,
    );
    if (existing) {
      setHighlightedId(existing.id);
      setNotice("이미 작업 목록에 있는 기사입니다. 해당 행을 표시했습니다.");
    }
    collecting.current = true;
    setLoading(true);
    try {
      const article = await collectArticle(normalized);
      addToWorkspace([article]);
      setHighlightedId(article.id);
      setNotice(
        article.collectionOrigin === "database"
          ? "이미 추출된 기사입니다. DB에 저장된 기사와 현재 작업 상태를 불러왔습니다."
          : "새 기사를 작업 목록에 추가했습니다. 바로 번역을 시작할 수 있습니다.",
      );
    } catch (error) {
      setError(asApiError(error));
    } finally {
      collecting.current = false;
      setLoading(false);
    }
  }

  function toggleArticle(sourceUrl: string) {
    const id = articles.find((article) => article.sourceUrl === sourceUrl)?.id;
    if (id)
      setWorkspace((old) => ({
        ...old,
        selectedIds: old.selectedIds.includes(id)
          ? old.selectedIds.filter((item) => item !== id)
          : [...old.selectedIds, id],
      }));
  }

  const targets = selectedUrls.flatMap((sourceUrl) => {
    const article = articles.find((article) => article.sourceUrl === sourceUrl);
    return article ? [article] : [];
  });
  const refreshWorkspace = useCallback(
    () => setRestoreTick((value) => value + 1),
    [],
  );

  return (
    <main>
      <h1>기사 수집 및 번역 준비</h1>
      <p className="page-description">
        URL 또는 기간으로 기사를 수집하면 작업 목록에 자동으로 추가됩니다.
      </p>
      <div className="workspace">
        <section className="panel" aria-labelledby="collection-heading">
          <div className="panel-heading">
            <h2 id="collection-heading">기사 수집</h2>
            <button onClick={() => setHistoryOpen(true)}>수집 이력</button>
          </div>
          <div className="mode-switch" role="group" aria-label="수집 방식">
            <button
              type="button"
              aria-pressed={mode === "url"}
              onClick={() => setMode("url")}
            >
              URL 입력
            </button>
            <button
              type="button"
              aria-pressed={mode === "period"}
              onClick={() => setMode("period")}
            >
              기간 선택
            </button>
          </div>
          {mode === "url" ? (
            <form onSubmit={handleCollect}>
              <div hidden={mode !== "url"}>
                <label htmlFor="article-url">개별 기사 URL</label>
                <input
                  id="article-url"
                  type="url"
                  value={url}
                  onChange={(event) => setUrl(event.target.value)}
                  placeholder="https://www.sogang.ac.kr/ko/detail/기사번호"
                  disabled={loading}
                  required={mode === "url"}
                />
              </div>
              <button
                className="collect-button"
                type="submit"
                disabled={loading || restoring}
              >
                {loading ? "기사 수집 중…" : "기사 가져오기"}
              </button>
            </form>
          ) : (
            <PeriodCollectionPanel onAdd={addToWorkspace} />
          )}
          <div className="feedback" role="status" aria-live="polite">
            {loading ? "기사를 가져오고 있습니다. 잠시 기다려 주세요." : notice}
          </div>
          {error && (
            <ErrorNotice
              error={error}
              context={errorContext}
              onRetry={() => {
                const form =
                  document.querySelector<HTMLFormElement>(".panel form");
                if (!loading) form?.requestSubmit();
              }}
              onRefresh={() => {
                setRestoreTick((value) => value + 1);
              }}
            />
          )}
          {restoring && <p role="status">보관한 작업 목록을 불러오는 중…</p>}
          {storageFailed && (
            <p className="error" role="alert">
              브라우저에 작업 목록을 보관하지 못했습니다. 브라우저 저장 설정을
              확인하세요. 기사는 수집 이력에서 다시 추가할 수 있습니다.
            </p>
          )}
          <CategoryTabs
            articles={articles}
            value={category}
            onChange={setCategory}
          />
          <ArticleList
            articles={visibleArticles}
            selectedUrls={selectedUrls}
            highlightedId={highlightedId}
            onToggle={toggleArticle}
          />
          <div className="list-actions">
            <button
              type="button"
              disabled={!visibleArticles.length}
              onClick={() =>
                setWorkspace((old) => ({
                  ...old,
                  selectedIds: [
                    ...new Set([
                      ...old.selectedIds,
                      ...visibleArticles.map((article) => article.id),
                    ]),
                  ],
                }))
              }
            >
              현재 분류 전체 선택
            </button>
            <button
              type="button"
              disabled={!targets.length}
              onClick={() =>
                setWorkspace((old) => ({ ...old, selectedIds: [] }))
              }
            >
              전체 해제
            </button>
            <button
              disabled={!targets.length}
              onClick={() =>
                setWorkspace((old) => ({
                  ...old,
                  ids: old.ids.filter((id) => !old.selectedIds.includes(id)),
                  selectedIds: [],
                }))
              }
            >
              선택 기사 목록에서 제외
            </button>
          </div>
        </section>
        <TranslationPanel
          targets={targets}
          onAutomaticComplete={refreshWorkspace}
          onRemove={(sourceUrl) =>
            setWorkspace((old) => ({
              ...old,
              selectedIds: old.selectedIds.filter(
                (id) => records[id]?.sourceUrl !== sourceUrl,
              ),
            }))
          }
        />
      </div>
      {historyOpen && (
        <CollectionHistoryDialog
          existingIds={workspace.ids}
          onClose={() => setHistoryOpen(false)}
          onAdd={(values) => {
            addToWorkspace(values);
            setHistoryOpen(false);
            setNotice(`${values.length}건을 작업 목록에 추가했습니다.`);
          }}
        />
      )}
    </main>
  );
}

export default MainPage;
