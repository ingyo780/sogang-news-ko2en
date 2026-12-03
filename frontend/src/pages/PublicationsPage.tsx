import { useEffect, useRef, useState } from "react";
import { Link, useLocation } from "react-router";
import {
  getArticles,
  getPublication,
  publishArticle,
  reconcilePublication,
} from "../api/articles";
import type { ArticleStatus, ArticleSummary, Publication } from "../types";
import { formatDate, statusLabel } from "../utils/articleStatus";
import { confirmPublish } from "../utils/confirmPublish";

type Tab = "ready" | "publishing" | "published" | "failed";
const tabs: { id: Tab; label: string; statuses: ArticleStatus[] }[] = [
  { id: "ready", label: "검증 완료", statuses: ["APPROVED"] },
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
  const [articles, setArticles] = useState<ArticleSummary[]>([]);
  const [jobs, setJobs] = useState<Record<string, Publication>>({});
  const [jobErrors, setJobErrors] = useState<Record<string, string>>({});
  const [selected, setSelected] = useState<string[]>([]);
  const [notice, setNotice] = useState<string>(location.state?.notice ?? "");
  const [error, setError] = useState("");
  const [actionErrors, setActionErrors] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const running = useRef(false);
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
        const nextErrors: Record<string, string> = {};
        results.forEach((result, index) => {
          if (result.status === "fulfilled")
            nextJobs[targets[index].id] = result.value;
          else
            nextErrors[targets[index].id] =
              "게시 상태를 불러오지 못했습니다. 목록을 새로고침해 주세요.";
        });
        setArticles(rows);
        setJobs(nextJobs);
        setJobErrors(nextErrors);
        setError("");
        setSelected((current) =>
          current.filter((id) =>
            rows.some(
              (article) => article.id === id && article.status === "APPROVED",
            ),
          ),
        );
        if (rows.some((article) => article.status === "PUBLISHING"))
          timer = window.setTimeout(load, 2500);
      } catch (error) {
        if (active)
          setError(
            error instanceof Error
              ? error.message
              : "목록을 불러오지 못했습니다.",
          );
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
    if (running.current || !selected.length) return;
    if (
      !confirmPublish(
        selected.map(
          (id) => articles.find((article) => article.id === id)?.titleKo ?? id,
        ),
      )
    )
      return;
    running.current = true;
    setBusy(true);
    setActionErrors([]);
    setError("");
    let succeeded = 0;
    const failures: string[] = [];
    for (const id of selected) {
      try {
        await publishArticle(id);
        succeeded++;
      } catch (error) {
        failures.push(
          `${articles.find((article) => article.id === id)?.titleKo ?? id}: ${error instanceof Error ? error.message : "게시 요청 실패"}`,
        );
      }
    }
    setNotice(
      `게시 요청 ${succeeded}건 접수${failures.length ? `, 실패 ${failures.length}건` : ""}. 게시 중·게시 완료 탭에서 결과를 확인할 수 있습니다.`,
    );
    setActionErrors(failures);
    setSelected([]);
    setRefresh((value) => value + 1);
    if (succeeded && !failures.length) setTab("publishing");
    running.current = false;
    setBusy(false);
  }
  async function retry(article: ArticleSummary) {
    if (running.current) return;
    // 재시도는 다시 게시하는 것이므로 확인한다. 결과 확인(UNKNOWN)은 게시하지 않는다.
    if (
      article.status === "UPLOAD_FAILED" &&
      !confirmPublish([article.titleKo])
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
      setError(
        error instanceof Error
          ? error.message
          : "게시 요청을 처리하지 못했습니다.",
      );
    } finally {
      setRefresh((value) => value + 1);
      running.current = false;
      setBusy(false);
    }
  }
  const rows = articles.filter((article) =>
    tabs.find((item) => item.id === tab)!.statuses.includes(article.status),
  );
  const ready = articles.filter((article) => article.status === "APPROVED");
  const allSelected =
    ready.length > 0 && ready.every((article) => selected.includes(article.id));
  return (
    <main>
      <h1>검증 완료·게시</h1>
      <p className="page-description">
        검증이 끝난 기사를 선택해 홈페이지에 게시하세요. 게시 중에는 결과가
        자동으로 갱신됩니다.
      </p>
      <div className="detail-actions">
        <button
          disabled={busy || loading}
          onClick={() => {
            setLoading(true);
            setRefresh((value) => value + 1);
          }}
        >
          목록 새로고침
        </button>
        <Link to="/review">검증 대기 목록</Link>
      </div>
      {notice && (
        <p className="success-notice" role="status">
          {notice}
        </p>
      )}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {!!actionErrors.length && (
        <ul className="error" role="alert">
          {actionErrors.map((message, index) => (
            <li key={index}>{message}</li>
          ))}
        </ul>
      )}
      <div className="workflow-tabs" role="group" aria-label="게시 상태 필터">
        {tabs.map((item) => (
          <button
            key={item.id}
            aria-pressed={tab === item.id}
            onClick={() => setTab(item.id)}
          >
            {item.label} (
            {
              articles.filter((article) =>
                item.statuses.includes(article.status),
              ).length
            }
            )
          </button>
        ))}
      </div>
      {tab === "ready" && (
        <div className="selection-toolbar">
          <label>
            <input
              type="checkbox"
              checked={allSelected}
              disabled={busy || !ready.length || loading}
              onChange={() =>
                setSelected(
                  allSelected ? [] : ready.map((article) => article.id),
                )
              }
            />{" "}
            전체 선택
          </label>
          <button
            className="primary-button"
            disabled={busy || !selected.length || loading}
            onClick={publishSelected}
          >
            {busy ? "게시 요청 중…" : `선택 기사 게시 (${selected.length}건)`}
          </button>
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
          return (
            <li key={article.id} className="workflow-card">
              {article.status === "APPROVED" && (
                <input
                  type="checkbox"
                  aria-label={`${article.titleKo} 게시 선택`}
                  checked={selected.includes(article.id)}
                  disabled={busy || loading}
                  onChange={() =>
                    setSelected((current) =>
                      current.includes(article.id)
                        ? current.filter((id) => id !== article.id)
                        : [...current, article.id],
                    )
                  }
                />
              )}
              {article.thumbnailUrl && (
                <img className="thumbnail" src={article.thumbnailUrl} alt="" />
              )}
              <div className="workflow-content">
                <span className="status-badge">
                  {statusLabel[article.status]}
                </span>
                <h2>
                  <Link to={`/articles/${article.id}`}>{article.titleKo}</Link>
                </h2>
                <p className="preserve-lines">{article.titleEn}</p>
                <p className="hint">
                  검증 완료: {formatDate(article.reviewedAt)}
                </p>
                {job && (
                  <p className="hint">
                    {phaseLabel[job.phase] ?? statusLabel[article.status]} ·
                    이미지 {job.uploadedImages}/{job.totalImages}
                    {job.publishedAt &&
                      ` · 게시: ${formatDate(job.publishedAt)}`}
                  </p>
                )}
                {job?.error && <p className="error">{job.error.message}</p>}
                {jobErrors[article.id] && (
                  <p className="error">{jobErrors[article.id]}</p>
                )}
              </div>
              <div className="card-actions">
                <Link to={`/articles/${article.id}`}>내용 확인</Link>
                {article.publishedUrl && (
                  <a
                    href={article.publishedUrl}
                    target="_blank"
                    rel="noreferrer"
                  >
                    게시된 기사 보기
                  </a>
                )}
                {["UPLOAD_FAILED", "UPLOAD_UNKNOWN"].includes(
                  article.status,
                ) && (
                  <button disabled={busy} onClick={() => retry(article)}>
                    {article.status === "UPLOAD_UNKNOWN"
                      ? "게시 결과 확인"
                      : "게시 재시도"}
                  </button>
                )}
              </div>
            </li>
          );
        })}
      </ul>
    </main>
  );
}
