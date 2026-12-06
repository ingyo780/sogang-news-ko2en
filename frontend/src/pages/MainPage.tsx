import { useCallback, useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import { collectArticle, getArticle, summarizeArticle } from "../api/articles";
import CollectionHistoryDialog from "../components/CollectionHistoryDialog";
import ErrorNotice from "../components/ErrorNotice";
import RestoreDialog from "../components/RestoreDialog";
import TextOnlyCollectionDialog from "../components/TextOnlyCollectionDialog";
import { ApiError, asApiError } from "../utils/apiError";
import {
  loadLastWorkspace,
  loadWorkspace,
  persistWorkspace,
  replacedWorkspace,
  unfinishedWorkspace,
} from "../utils/collectionWorkspace";
import type { CollectionWorkspace } from "../utils/collectionWorkspace";
import {
  isSessionStarted,
  markSessionStarted,
  readSessionFlag,
  writeSessionFlag,
} from "../utils/sessionState";
import ArticleList from "../components/ArticleList";
import TranslationPanel from "../components/TranslationPanel";
import PeriodCollectionPanel from "../components/PeriodCollectionPanel";
import CategoryTabs from "../components/CategoryTabs";
import { filterCategory } from "../utils/articleCategory";
import type { CategoryFilter } from "../utils/articleCategory";
import type { ArticleStatus, CollectedArticle } from "../types";
import { normalizeArticleUrl } from "../utils/articleUrl";
import { mapConcurrent } from "../utils/translationSelection";

const hidePublishedKey = "sogang.session.hide-published.v1";
const isPublished = (article: { status: ArticleStatus }) =>
  article.status === "PUBLISHED";

function MainPage() {
  const [mode, setMode] = useState<"url" | "period">("period");
  const [url, setUrl] = useState("");
  const [category, setCategory] = useState<CategoryFilter>("ALL");
  const [workspace, setWorkspace] = useState(loadWorkspace);
  const [records, setRecords] = useState<Record<string, CollectedArticle>>({});
  // 재시작(새 탭·브라우저를 열거나 로그아웃 후 로그인)이면 복구 여부를 정하기 전까지
  // 지난 작업 목록(localStorage)을 덮어쓰지 않는다.
  const [sessionReady, setSessionReady] = useState(isSessionStarted);
  const [checkingPrevious, setCheckingPrevious] = useState(
    () => !isSessionStarted() && loadLastWorkspace().ids.length > 0,
  );
  const [restoreOffer, setRestoreOffer] = useState<CollectionWorkspace | null>(
    null,
  );
  const [historyOpen, setHistoryOpen] = useState(false);
  const [collectionOpen, setCollectionOpen] = useState(true);
  const [periodRunning, setPeriodRunning] = useState(false);
  const [hidePublished, setHidePublished] = useState(() =>
    readSessionFlag(hidePublishedKey),
  );
  const hidePublishedRef = useRef(hidePublished);
  const [restoring, setRestoring] = useState(!!workspace.ids.length);
  const [restoreTick, setRestoreTick] = useState(0);
  const [storageFailed, setStorageFailed] = useState(false);
  const [loading, setLoading] = useState(false);
  const [textOnlyUrl, setTextOnlyUrl] = useState<string | null>(null);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState<ApiError | null>(null);
  const [errorContext, setErrorContext] = useState<"collection" | "history">(
    "collection",
  );
  const [highlightedId, setHighlightedId] = useState<string | null>(null);
  const collecting = useRef(false);
  const urlForm = useRef<HTMLFormElement>(null);
  const articles = workspace.ids.flatMap((id) =>
    records[id] ? [records[id]] : [],
  );
  const publishedCount = articles.filter(isPublished).length;
  // 게시 완료 숨김이 켜져 있으면 목록·분류 건수·번역 대상에서 모두 뺀다.
  const shownArticles = hidePublished
    ? articles.filter((article) => !isPublished(article))
    : articles;
  const visibleArticles = filterCategory(shownArticles, category);
  const targets = shownArticles.filter((article) =>
    workspace.selectedIds.includes(article.id),
  );
  const selectedUrls = targets.map((article) => article.sourceUrl);

  useEffect(() => {
    const saved = persistWorkspace(workspace, sessionReady);
    queueMicrotask(() => setStorageFailed(!saved));
  }, [workspace, sessionReady]);
  useEffect(() => {
    hidePublishedRef.current = hidePublished;
    writeSessionFlag(hidePublishedKey, hidePublished);
  }, [hidePublished]);

  // 재시작 후 첫 진입: 지난 목록에서 번역을 시작했지만 승인 전인 기사가 있으면 복구를 묻는다.
  useEffect(() => {
    if (sessionReady) return;
    let active = true;
    const last = loadLastWorkspace();
    if (!last.ids.length) {
      queueMicrotask(() => {
        if (!active) return;
        markSessionStarted();
        setSessionReady(true);
      });
      return () => {
        active = false;
      };
    }
    mapConcurrent(last.ids, getArticle).then((results) => {
      if (!active) return;
      const loaded: Record<string, CollectedArticle> = {};
      const statuses: Record<string, ArticleStatus> = {};
      let failure: ApiError | null = null;
      results.forEach((result, index) => {
        const id = last.ids[index];
        if (result.status === "fulfilled") {
          loaded[id] = {
            ...summarizeArticle(result.value),
            collectionOrigin: last.origins[id] ?? "database",
          };
          statuses[id] = result.value.status;
        } else if (asApiError(result.reason).status !== 404)
          failure = asApiError(result.reason);
      });
      setCheckingPrevious(false);
      // 확인하지 못하면 지난 목록을 지우지 않고 다시 시도할 수 있게 둔다.
      if (failure) {
        setError(failure);
        setErrorContext("history");
        return;
      }
      setError(null);
      const offer = unfinishedWorkspace(last, statuses);
      if (!offer.ids.length) {
        markSessionStarted();
        setSessionReady(true);
        return;
      }
      setRecords((old) => ({ ...old, ...loaded }));
      setRestoreOffer(offer);
    });
    return () => {
      active = false;
    };
  }, [sessionReady, restoreTick]);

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

  function finishSessionStart() {
    markSessionStarted();
    setSessionReady(true);
    setRestoreOffer(null);
  }

  function acceptRestore() {
    if (!restoreOffer) return;
    const offer = restoreOffer;
    setWorkspace((old) => ({
      ids: [...new Set([...offer.ids, ...old.ids])],
      selectedIds: [...new Set([...offer.selectedIds, ...old.selectedIds])],
      origins: { ...offer.origins, ...old.origins },
    }));
    finishSessionStart();
  }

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

  // 기간 수집은 누적하지 않고 작업 목록을 그 기간의 기사로 교체한다.
  const replaceWithPeriod = useCallback((values: CollectedArticle[]) => {
    setRecords((old) => ({
      ...old,
      ...Object.fromEntries(values.map((article) => [article.id, article])),
    }));
    const next = replacedWorkspace(values);
    if (hidePublishedRef.current)
      next.selectedIds = values
        .filter((article) => !isPublished(article))
        .map((article) => article.id);
    setWorkspace(next);
    setHighlightedId(null);
  }, []);

  async function handleCollect(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (collecting.current || mode !== "url") return;
    let normalized: string;
    try {
      normalized = normalizeArticleUrl(url);
    } catch (error) {
      setErrorContext("collection");
      setNotice("");
      setHighlightedId(null);
      setError(new ApiError("INVALID_ARTICLE_URL", (error as Error).message));
      return;
    }
    await collectUrl(normalized);
  }

  async function collectUrl(normalized: string, textOnly = false) {
    if (collecting.current) return;
    setTextOnlyUrl(null);
    setError(null);
    setErrorContext("collection");
    setNotice("");
    setHighlightedId(null);
    // 가져오기를 누르면 기사 수집 묶음을 접고, 오류가 나면 다시 펼쳐 보여준다.
    setCollectionOpen(false);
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
      const article = await collectArticle(normalized, textOnly);
      addToWorkspace([article]);
      setHighlightedId(article.id);
      setNotice(
        (article.collectionOrigin === "database"
          ? "이미 추출된 기사입니다. DB에 저장된 기사와 현재 작업 상태를 불러왔습니다."
          : textOnly
            ? "제목과 본문 텍스트를 작업 목록에 추가했습니다. 바로 번역을 시작할 수 있습니다."
            : "새 기사를 작업 목록에 추가했습니다. 바로 번역을 시작할 수 있습니다.") +
          (hidePublished && isPublished(article)
            ? " 게시 완료된 기사라 목록에서 숨겨져 있습니다."
            : ""),
      );
    } catch (error) {
      const failure = asApiError(error);
      setError(failure);
      if (!textOnly && failure.code === "COLLECTION_TEXT_ONLY_AVAILABLE")
        setTextOnlyUrl(normalized);
      setCollectionOpen(true);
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

  function toggleHidePublished() {
    const next = !hidePublished;
    setHidePublished(next);
    // 숨길 때는 게시 완료 기사의 선택도 해제한다.
    if (next)
      setWorkspace((old) => ({
        ...old,
        selectedIds: old.selectedIds.filter(
          (id) => !records[id] || !isPublished(records[id]),
        ),
      }));
  }

  const refreshWorkspace = useCallback(
    () => setRestoreTick((value) => value + 1),
    [],
  );
  const closeCollection = useCallback(() => setCollectionOpen(false), []);
  const openCollection = useCallback(() => setCollectionOpen(true), []);
  const allVisibleSelected =
    visibleArticles.length > 0 &&
    visibleArticles.every((article) =>
      workspace.selectedIds.includes(article.id),
    );

  return (
    <main id="main-content" tabIndex={-1}>
      <div className="workspace">
        <section className="panel" aria-labelledby="collection-heading">
          <div className="panel-heading">
            <h2 id="collection-heading" className="section-heading">
              <button
                type="button"
                className="section-toggle"
                aria-expanded={collectionOpen}
                aria-controls="collection-body"
                onClick={() => setCollectionOpen((value) => !value)}
              >
                기사 수집
                <span className="toggle-icon" aria-hidden="true">
                  ▾
                </span>
              </button>
              {!collectionOpen && (periodRunning || loading) && (
                <span className="collecting-indicator">수집 중…</span>
              )}
            </h2>
            {collectionOpen && (
              <button onClick={() => setHistoryOpen(true)}>수집 이력</button>
            )}
          </div>
          <div id="collection-body" hidden={!collectionOpen}>
            <div className="mode-switch" role="group" aria-label="수집 방식">
              <button
                type="button"
                aria-pressed={mode === "period"}
                onClick={() => setMode("period")}
              >
                기간 선택
              </button>
              <button
                type="button"
                aria-pressed={mode === "url"}
                onClick={() => setMode("url")}
              >
                URL 입력
              </button>
            </div>
            <form
              ref={urlForm}
              onSubmit={handleCollect}
              hidden={mode !== "url"}
            >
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
              <button
                className="collect-button"
                type="submit"
                disabled={loading || restoring}
              >
                {loading ? "기사 수집 중…" : "기사 가져오기"}
              </button>
            </form>
            {/* 접거나 URL 입력으로 바꿔도 기간 수집 진행을 계속 확인하도록 항상 마운트한다. */}
            <div hidden={mode !== "period"}>
              <PeriodCollectionPanel
                onCollected={replaceWithPeriod}
                onRunningChange={setPeriodRunning}
                onSubmit={closeCollection}
                onProblem={openCollection}
              />
            </div>
            <div className="feedback" role="status" aria-live="polite">
              {loading
                ? "기사를 가져오고 있습니다. 잠시 기다려 주세요."
                : notice}
            </div>
            {error && errorContext === "collection" && (
              <ErrorNotice
                error={error}
                context="collection"
                onRetry={() => {
                  if (!loading) urlForm.current?.requestSubmit();
                }}
              />
            )}
          </div>
          {error && errorContext === "history" && (
            <ErrorNotice
              error={error}
              context="history"
              onRefresh={() => {
                if (!sessionReady) setCheckingPrevious(true);
                setRestoreTick((value) => value + 1);
              }}
            />
          )}
          {checkingPrevious && <p role="status">이전 작업을 확인하는 중…</p>}
          {restoring && <p role="status">보관한 작업 목록을 불러오는 중…</p>}
          {storageFailed && (
            <p className="error" role="alert">
              브라우저에 작업 목록을 보관하지 못했습니다. 브라우저 저장 설정을
              확인하세요. 기사는 수집 이력에서 다시 추가할 수 있습니다.
            </p>
          )}
          <CategoryTabs
            articles={shownArticles}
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
            {/* 보이는 기사가 모두 선택돼 있으면 '전체 해제', 아니면 '전체 선택' */}
            <button
              type="button"
              disabled={!visibleArticles.length}
              onClick={() => {
                const ids = visibleArticles.map((article) => article.id);
                setWorkspace((old) => ({
                  ...old,
                  selectedIds: allVisibleSelected
                    ? old.selectedIds.filter((id) => !ids.includes(id))
                    : [...new Set([...old.selectedIds, ...ids])],
                }));
              }}
            >
              {allVisibleSelected ? "전체 해제" : "전체 선택"}
            </button>
            <button
              type="button"
              aria-pressed={hidePublished}
              disabled={!hidePublished && !publishedCount}
              onClick={toggleHidePublished}
            >
              {`${hidePublished ? "게시 완료 보이기" : "게시 완료 숨기기"} (${publishedCount})`}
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
      {textOnlyUrl && (
        <TextOnlyCollectionDialog
          onClose={() => setTextOnlyUrl(null)}
          onConfirm={() => void collectUrl(textOnlyUrl, true)}
        />
      )}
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
      {restoreOffer && (
        <RestoreDialog
          count={restoreOffer.ids.length}
          onAccept={acceptRestore}
          onDecline={finishSessionStart}
        />
      )}
    </main>
  );
}

export default MainPage;
