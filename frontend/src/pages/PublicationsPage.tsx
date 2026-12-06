import { useEffect, useRef, useState } from "react";
import { Link, useLocation } from "react-router";
import {
  getArticles,
  getPublication,
  publishArticle,
  reconcilePublication,
} from "../api/articles";
import type { ArticleStatus, ArticleSummary, Publication } from "../types";
import {
  formatDate,
  sortPublishedArticles,
  statusLabel,
} from "../utils/articleStatus";
import type { PublicationOrder } from "../utils/articleStatus";
import { confirmPublish } from "../utils/confirmPublish";
import ErrorNotice from "../components/ErrorNotice";
import { ApiError, asApiError } from "../utils/apiError";
import { fromControl } from "../utils/clickTarget";
import CategoryTabs from "../components/CategoryTabs";
import { categoryLabels, filterCategory } from "../utils/articleCategory";
import type { CategoryFilter } from "../utils/articleCategory";

type Tab = "ready" | "publishing" | "published" | "failed";
const tabs: { id: Tab; label: string; statuses: ArticleStatus[] }[] = [
  { id: "ready", label: "승인 완료", statuses: ["APPROVED"] },
  { id: "publishing", label: "게시 중", statuses: ["PUBLISHING"] },
  { id: "published", label: "게시 완료", statuses: ["PUBLISHED"] },
  {
    id: "failed",
    label: "실패·확인 필요",
    statuses: ["UPLOAD_FAILED", "UPLOAD_UNKNOWN"],
  },
];
const phaseLabel: Record<string, string> = {
  QUEUED: "게시 대기",
  DRAFT: "초안 준비",
  MEDIA: "이미지 업로드",
  CONTENT: "본문 반영",
  PUBLISH: "게시 처리",
  COMPLETE: "게시 완료",
};

export default function PublicationsPage() {
  const location = useLocation();
  const [tab, setTab] = useState<Tab>("ready");
  const [order, setOrder] = useState<PublicationOrder>("latest");
  const [category, setCategory] = useState<CategoryFilter>("ALL");
  const [articles, setArticles] = useState<ArticleSummary[]>([]);
  const [jobs, setJobs] = useState<Record<string, Publication>>({});
  const [jobErrors, setJobErrors] = useState<Record<string, ApiError>>({});
  const [selected, setSelected] = useState<string[]>([]);
  const [notice, setNotice] = useState<string>(location.state?.notice ?? "");
  const [error, setError] = useState<ApiError | string>("");
  const [actionErrors, setActionErrors] = useState<
    { id: string; title: string; error: ApiError }[]
  >([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const running = useRef(false);
  // 단계가 상위, 분류가 하위: 단계를 바꾸면 분류는 '전체'로 돌아간다.
  function changeTab(next: Tab) {
    setTab(next);
    setCategory("ALL");
    setSelected([]);
  }
  function toggleSelected(id: string) {
    setSelected((current) =>
      current.includes(id)
        ? current.filter((item) => item !== id)
        : [...current, id],
    );
  }
  useEffect(() => {
    let active = true;
    let timer: number | undefined;
    async function load() {
      try {
        const rows = (
          await Promise.all(
            tabs
              .flatMap((item) => item.statuses)
              .map((status) => getArticles(status)),
          )
        ).flat();
        const targets = rows.filter((article) => article.status !== "APPROVED");
        const results = await Promise.allSettled(
          targets.map((article) => getPublication(article.id)),
        );
        if (!active) return;
        const nextJobs: Record<string, Publication> = {};
        const nextErrors: Record<string, ApiError> = {};
        results.forEach((result, index) => {
          if (result.status === "fulfilled")
            nextJobs[targets[index].id] = result.value;
          else nextErrors[targets[index].id] = asApiError(result.reason);
        });
        setArticles(rows);
        setJobs(nextJobs);
        setJobErrors(nextErrors);
        setSelected((current) =>
          current.filter((id) =>
            rows.some(
              (article) =>
                article.id === id &&
                ["APPROVED", "UPLOAD_FAILED", "UPLOAD_UNKNOWN"].includes(
                  article.status,
                ),
            ),
          ),
        );
        if (rows.some((article) => article.status === "PUBLISHING"))
          timer = window.setTimeout(load, 2500);
      } catch (error) {
        if (active) setError(asApiError(error));
      } finally {
        if (active) setLoading(false);
      }
    }
    void load();
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [refresh]);

  async function publishSelected() {
    const targets = selectedArticles.filter(
      (article) => article.status !== "UPLOAD_UNKNOWN",
    );
    if (running.current || !targets.length) return;
    if (
      !confirmPublish(
        targets.map((article) => article.titleKo),
        targets.map(
          (article) => categoryLabels[article.category ?? "UNKNOWN"],
        ),
      )
    )
      return;
    running.current = true;
    setBusy(true);
    setActionErrors([]);
    setError("");
    let succeeded = 0;
    const accepted = new Set<string>();
    const failures: { id: string; title: string; error: ApiError }[] = [];
    for (const article of targets) {
      try {
        await publishArticle(article.id);
        succeeded++;
        accepted.add(article.id);
      } catch (error) {
        failures.push({
          id: article.id,
          title: article.titleKo,
          error: asApiError(error),
        });
      }
    }
    setNotice(
      `${tab === "failed" ? "재게시" : "게시"} 요청 ${succeeded}건 접수${failures.length ? `, 실패 ${failures.length}건` : ""}. 게시 중·게시 완료 탭에서 결과를 확인할 수 있습니다.`,
    );
    setActionErrors(failures);
    setSelected((current) => current.filter((id) => !accepted.has(id)));
    setRefresh((value) => value + 1);
    if (
      succeeded &&
      !failures.length &&
      selectedArticles.every((article) => accepted.has(article.id))
    )
      changeTab("publishing");
    running.current = false;
    setBusy(false);
  }
  async function checkSelected() {
    const targets = selectedArticles.filter(
      (article) => article.status === "UPLOAD_UNKNOWN",
    );
    if (running.current || !targets.length) return;
    running.current = true;
    setBusy(true);
    setError("");
    setActionErrors([]);
    const failures: { id: string; title: string; error: ApiError }[] = [];
    let checked = 0;
    try {
      for (const article of targets) {
        try {
          const job = await getPublication(article.id);
          if (job.state === "UNKNOWN") await reconcilePublication(article.id);
          checked++;
        } catch (cause) {
          failures.push({
            id: article.id,
            title: article.titleKo,
            error: asApiError(cause),
          });
        }
      }
      setNotice(
        `게시 결과 ${checked}건 조회${failures.length ? `, 조회 실패 ${failures.length}건` : ""}. 목록에서 최신 상태를 확인해 주세요.`,
      );
      setActionErrors(failures);
    } finally {
      setRefresh((value) => value + 1);
      running.current = false;
      setBusy(false);
    }
  }
  async function retry(article: ArticleSummary) {
    if (running.current) return;
    // 재시도는 다시 게시하는 것이므로 확인한다. 결과 확인(UNKNOWN)은 게시하지 않는다.
    if (
      article.status === "UPLOAD_FAILED" &&
      !confirmPublish(
        [article.titleKo],
        [categoryLabels[article.category ?? "UNKNOWN"]],
      )
    )
      return;
    running.current = true;
    setBusy(true);
    setError("");
    setActionErrors([]);
    try {
      const job =
        article.status === "UPLOAD_UNKNOWN"
          ? await reconcilePublication(article.id)
          : await publishArticle(article.id);
      setNotice(
        job.state === "UNKNOWN"
          ? "게시 여부를 아직 확인하지 못했습니다. 잠시 후 결과를 다시 확인해 주세요."
          : job.state === "PUBLISHED"
            ? "게시 완료를 확인했습니다."
            : "게시 작업이 접수되었습니다. 진행 결과를 확인해 주세요.",
      );
    } catch (error) {
      setError(asApiError(error));
    } finally {
      setRefresh((value) => value + 1);
      running.current = false;
      setBusy(false);
    }
  }
  async function checkPublication(id: string) {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setError("");
    try {
      let job = await getPublication(id);
      if (job.state === "UNKNOWN") job = await reconcilePublication(id);
      setJobs((current) => ({ ...current, [id]: job }));
      changeTab(
        job.state === "PUBLISHED"
          ? "published"
          : job.state === "FAILED" || job.state === "UNKNOWN"
            ? "failed"
            : "publishing",
      );
      setNotice(
        job.state === "PUBLISHED"
          ? "기존 게시 완료를 확인했습니다."
          : job.state === "UNKNOWN"
            ? "게시 여부를 아직 확인하지 못했습니다. 오류 안내에 따라 기존 WordPress 글을 확인하세요."
            : job.state === "FAILED"
              ? "게시 실패 상태를 확인했습니다. 원인을 해결한 뒤 재시도할 수 있습니다."
              : "기존 게시 작업을 확인했습니다. 진행 결과를 확인해 주세요.",
      );
    } catch (error) {
      setError(asApiError(error));
    } finally {
      setRefresh((value) => value + 1);
      running.current = false;
      setBusy(false);
    }
  }
  // 단계별 기사 → 그 안에서 분류별로 나눈다.
  const stageArticles = articles.filter((article) =>
    tabs.find((item) => item.id === tab)!.statuses.includes(article.status),
  );
  const categoryRows = filterCategory(stageArticles, category);
  const rows =
    tab === "published"
      ? sortPublishedArticles(categoryRows, jobs, order)
      : categoryRows;
  const selectableRows = rows.filter((article) =>
    ["APPROVED", "UPLOAD_FAILED", "UPLOAD_UNKNOWN"].includes(article.status),
  );
  const selectedArticles = selectableRows.filter((article) =>
    selected.includes(article.id),
  );
  const publishCount = selectedArticles.filter(
    (article) => article.status !== "UPLOAD_UNKNOWN",
  ).length;
  const checkCount = selectedArticles.length - publishCount;
  const allSelected =
    selectableRows.length > 0 &&
    selectableRows.every((article) => selected.includes(article.id));
  return (
    <main id="main-content" tabIndex={-1} className="publications-page">
      {notice && (
        <p className="success-notice" role="status">
          {notice}
        </p>
      )}
      {error && (
        <ErrorNotice
          error={error}
          context="publication"
          onRefresh={() => setRefresh((value) => value + 1)}
        />
      )}
      {!!actionErrors.length && (
        <ul>
          {actionErrors.map((failure) => (
            <li key={failure.id}>
              <strong>{failure.title}</strong>
              <ErrorNotice
                error={failure.error}
                context="publication"
                articleId={failure.id}
                onCheckPublication={() => {
                  void checkPublication(failure.id);
                }}
                onRefresh={() => setRefresh((value) => value + 1)}
              />
            </li>
          ))}
        </ul>
      )}
      <div className="workflow-tabs" role="group" aria-label="게시 상태 필터">
        {tabs.map((item) => (
          <button
            key={item.id}
            aria-pressed={tab === item.id}
            disabled={busy}
            onClick={() => changeTab(item.id)}
          >
            {`${item.label} (${
              articles.filter((article) =>
                item.statuses.includes(article.status),
              ).length
            })`}
          </button>
        ))}
      </div>
      <CategoryTabs
        articles={stageArticles}
        value={category}
        disabled={busy}
        onChange={(value) => {
          setCategory(value);
          setSelected([]);
        }}
      />
      {tab === "published" && (
        <div className="selection-toolbar">
          <select
            className="category-select"
            aria-label="게시 완료 기사 정렬"
            value={order}
            onChange={(event) =>
              setOrder(event.target.value === "source" ? "source" : "latest")
            }
          >
            <option value="latest">최신 게시 순</option>
            <option value="source">원본 게시 날짜 순</option>
          </select>
        </div>
      )}
      {(tab === "ready" || tab === "failed") && (
        <div className="selection-toolbar">
          {/* 모두 선택돼 있으면 '전체 해제', 아니면 '전체 선택' */}
          <button
            type="button"
            disabled={busy || loading || !selectableRows.length}
            onClick={() =>
              setSelected(
                allSelected ? [] : selectableRows.map((article) => article.id),
              )
            }
          >
            {allSelected ? "전체 해제" : "전체 선택"}
          </button>
          <button
            className="primary-button"
            disabled={busy || !publishCount || loading}
            onClick={publishSelected}
          >
            {busy
              ? "요청 처리 중…"
              : tab === "failed"
                ? `선택 기사 다시 게시하기 (${publishCount}건)`
                : `선택 기사 게시 (${publishCount}건)`}
          </button>
          {tab === "failed" && (
            <button
              disabled={busy || loading || !checkCount}
              onClick={checkSelected}
            >
              선택 기사 게시 결과 확인 ({checkCount}건)
            </button>
          )}
        </div>
      )}
      {loading && <p role="status">목록을 불러오는 중…</p>}
      {!loading && !rows.length && !error && (
        <p className="empty-state">
          {tabs.find((item) => item.id === tab)!.label} 기사가 없습니다.
        </p>
      )}
      <ul className="workflow-list">
        {rows.map((article) => {
          const job = jobs[article.id];
          // 승인 완료와 실패·확인 필요 기사는 카드 전체를 눌러 선택한다.
          const failedStatus = ["UPLOAD_FAILED", "UPLOAD_UNKNOWN"].includes(
            article.status,
          );
          const canSelect = article.status === "APPROVED" || failedStatus;
          const selectable = canSelect && !busy && !loading;
          const isSelected = selected.includes(article.id);
          const published = article.status === "PUBLISHED";
          return (
            <li
              key={article.id}
              className={`workflow-card${selectable ? " selectable" : ""}${isSelected ? " selected" : ""}`}
              onClick={(event) => {
                if (selectable && !fromControl(event))
                  toggleSelected(article.id);
              }}
            >
              {canSelect && (
                <input
                  className="visually-hidden"
                  type="checkbox"
                  aria-label={`${article.titleKo} ${article.status === "UPLOAD_UNKNOWN" ? "게시 결과 확인" : failedStatus ? "다시 게시" : "게시"} 선택`}
                  checked={isSelected}
                  disabled={busy || loading}
                  onChange={() => toggleSelected(article.id)}
                />
              )}
              {article.thumbnailUrl && (
                <img className="thumbnail" src={article.thumbnailUrl} alt="" />
              )}
              <div className="workflow-content">
                <span className="category-badge">
                  {categoryLabels[article.category ?? "UNKNOWN"]}
                </span>
                {published ? (
                  // 게시 완료: 영문 제목만 보여주고, 누르면 게시된 기사로 이동한다.
                  <h2 lang="en">
                    {article.publishedUrl ? (
                      <a
                        href={article.publishedUrl}
                        target="_blank"
                        rel="noreferrer"
                      >
                        {article.titleEn || article.titleKo}
                      </a>
                    ) : (
                      article.titleEn || article.titleKo
                    )}
                  </h2>
                ) : (
                  <>
                    <h2>
                      <Link to={`/articles/${article.id}`}>
                        {article.titleKo}
                      </Link>
                    </h2>
                    <p className="preserve-lines">{article.titleEn}</p>
                  </>
                )}
                <p className="hint">
                  {job?.reviewMode === "SKIPPED"
                    ? "승인 미실시 · 자동 게시"
                    : `승인 완료: ${formatDate(article.reviewedAt)}`}
                  {` · 원문 게시일: ${formatDate(article.publishedAt)}`}
                </p>
                {job && (
                  <p className="hint">
                    {phaseLabel[job.phase] ?? statusLabel[article.status]} ·
                    이미지 {job.uploadedImages}/{job.totalImages}
                    {job.completedAt &&
                      ` · 게시 처리 완료: ${formatDate(job.completedAt)}`}
                  </p>
                )}
                {job?.error && (
                  <ErrorNotice
                    error={job.error}
                    context="publication"
                    articleId={article.id}
                    onCheckPublication={
                      article.status === "UPLOAD_UNKNOWN"
                        ? () => {
                            void retry(article);
                          }
                        : undefined
                    }
                    onRefresh={() => setRefresh((value) => value + 1)}
                  />
                )}
                {jobErrors[article.id] && (
                  <ErrorNotice
                    error={jobErrors[article.id]}
                    context="publication"
                    articleId={article.id}
                    onCheckPublication={() => {
                      void checkPublication(article.id);
                    }}
                    onRefresh={() => setRefresh((value) => value + 1)}
                  />
                )}
              </div>
              {((article.publishedUrl && !published) || failedStatus) && (
                <div className="card-actions">
                  {article.publishedUrl && !published && (
                    <a
                      href={article.publishedUrl}
                      target="_blank"
                      rel="noreferrer"
                    >
                      게시된 기사 보기
                    </a>
                  )}
                  {failedStatus && (
                    <button disabled={busy} onClick={() => retry(article)}>
                      {article.status === "UPLOAD_UNKNOWN"
                        ? "게시 결과 확인"
                        : "다시 게시하기"}
                    </button>
                  )}
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </main>
  );
}
