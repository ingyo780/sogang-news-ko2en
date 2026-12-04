import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useOutletContext, useSearchParams } from "react-router";
import type { LayoutContext } from "../components/Layout";
import {
  approveArticle,
  getArticle,
  getArticles,
  getTranslationConfiguration,
  publishArticle,
  saveReviewDraft,
  translateArticle,
} from "../api/articles";
import type { TranslationConfiguration } from "../api/articles";
import type { Article } from "../types";
import ArticlePreview from "../components/ArticlePreview";
import WorkspaceDialog from "../components/WorkspaceDialog";
import {
  articleTitle,
  createDraft,
  draftArticle,
  isDraftDirty,
  pendingIssues,
  reviewEdits,
  reviewItems,
} from "../utils/reviewWorkspace";
import type { ReviewDraft } from "../utils/reviewWorkspace";
import { statusLabel } from "../utils/articleStatus";
import { confirmPublish } from "../utils/confirmPublish";

type Editor = {
  key: string;
  id: string;
  type: "text" | "caption";
  label: string;
  ko: string;
  value: string;
  required: boolean;
};
const canReview = (article: Article) =>
  ["IN_REVIEW", "NEEDS_CONFIRMATION", "TRANSLATION_FAILED"].includes(
    article.status,
  );
const canTranslate = (article: Article) =>
  [
    "COLLECTED",
    "TRANSLATION_FAILED",
    "NEEDS_CONFIRMATION",
    "IN_REVIEW",
    "REJECTED",
  ].includes(article.status);
const messageOf = (error: unknown) =>
  error instanceof Error ? error.message : "요청을 처리하지 못했습니다.";

export default function TranslationWorkspacePage() {
  const [params] = useSearchParams();
  const ids = useMemo(
    () =>
      [...new Set((params.get("ids") || "").split(",").filter(Boolean))].slice(
        0,
        100,
      ),
    [params],
  );
  const autoStart = params.get("start") === "1";
  return (
    <TranslationWorkspace
      key={`${ids.join(",")}:${autoStart}`}
      ids={ids}
      autoStart={autoStart}
    />
  );
}

function TranslationWorkspace({
  ids,
  autoStart,
}: {
  ids: string[];
  autoStart: boolean;
}) {
  const [articles, setArticles] = useState<Article[]>([]);
  const [activeId, setActiveId] = useState("");
  const [drafts, setDrafts] = useState<Record<string, ReviewDraft>>({});
  const [config, setConfig] = useState<TranslationConfiguration | null>(null);
  const [loading, setLoading] = useState(true);
  const [busyLabel, setBusyLabel] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [activeKey, setActiveKey] = useState("");
  const [editor, setEditor] = useState<Editor | null>(null);
  const [dialog, setDialog] = useState<"preview" | "retranslate" | null>(null);
  // 보기 설정은 헤더의 아이콘으로 연다 (Layout.tsx)
  const { viewSettingsOpen, setViewSettingsOpen } =
    useOutletContext<LayoutContext>();
  const [instructions, setInstructions] = useState("");
  const [fontSize, setFontSize] = useState(16);
  const [lineHeight, setLineHeight] = useState("1.8");
  const [publishScope, setPublishScope] = useState("current");
  const running = useRef(false);
  const translationRequests = useRef(new Map<string, Promise<Article>>());
  // 국문·영문 대조 영역(스크롤 상자)과 문단 줄들
  const scrollRef = useRef<HTMLDivElement>(null);
  const rowRefs = useRef(new Map<string, HTMLElement>());
  const updateArticle = useCallback(
    (value: Article) =>
      setArticles((current) =>
        current.map((article) => (article.id === value.id ? value : article)),
      ),
    [],
  );
  const acceptSaved = useCallback(
    (value: Article) => {
      updateArticle(value);
      setDrafts((current) => {
        const next = { ...current };
        delete next[value.id];
        return next;
      });
    },
    [updateArticle],
  );

  useEffect(() => {
    let active = true;
    async function load() {
      try {
        const [configuration, targets] = await Promise.all([
          getTranslationConfiguration().catch(() => null),
          ids.length
            ? Promise.resolve(ids)
            : Promise.all([
                getArticles("IN_REVIEW"),
                getArticles("NEEDS_CONFIRMATION"),
                getArticles("TRANSLATION_FAILED"),
                getArticles("TRANSLATING"),
              ]).then((groups) =>
                groups
                  .flat()
                  .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
                  .map((article) => article.id),
              ),
        ]);
        const results = await Promise.allSettled(
          targets.map((id) => getArticle(id)),
        );
        if (!active) return;
        const values = results.flatMap((result) =>
          result.status === "fulfilled" ? [result.value] : [],
        );
        const failed = results.filter(
          (result) => result.status === "rejected",
        ).length;
        setConfig(configuration);
        setArticles(values);
        setActiveId(values[0]?.id || "");
        setLoading(false);
        if (failed)
          setError(
            `${failed}개 기사를 불러오지 못했습니다. 수집 화면에서 다시 선택해 주세요.`,
          );
        if (!autoStart || !configuration?.configured) return;
        const pending = values.filter(
          (article) =>
            [
              "COLLECTED",
              "NEEDS_CONFIRMATION",
              "REJECTED",
              "TRANSLATION_FAILED",
            ].includes(article.status) &&
            !article.contentBlocks.some(
              (block) => block.type !== "image" && block.textEn,
            ),
        );
        if (!pending.length) return;
        running.current = true;
        for (const [index, article] of pending.entries()) {
          if (!active) break;
          setBusyLabel(`${index + 1}/${pending.length}건 번역 중`);
          updateArticle({ ...article, status: "TRANSLATING" });
          try {
            let request = translationRequests.current.get(article.id);
            if (!request) {
              request = translateArticle(article.id, {
                expectedUpdatedAt: article.updatedAt,
              });
              translationRequests.current.set(article.id, request);
            }
            const translated = await request;
            if (active) updateArticle(translated);
          } catch (error) {
            if (active)
              setError(`${articleTitle(article)}: ${messageOf(error)}`);
            const latest = await getArticle(article.id).catch(() => null);
            if (active && latest) updateArticle(latest);
          }
        }
        if (active)
          setNotice(
            "번역이 끝났습니다. 원문과 영문을 대조하고 영문 문단 아래의 확인 필요 항목을 검토해 주세요.",
          );
      } catch (error) {
        if (active) setError(messageOf(error));
      } finally {
        if (active) {
          setLoading(false);
          setBusyLabel("");
          running.current = false;
        }
      }
    }
    void load();
    return () => {
      active = false;
    };
  }, [ids, autoStart, updateArticle]);

  const pollingIds = articles
    .filter((article) => ["TRANSLATING", "PUBLISHING"].includes(article.status))
    .map((article) => article.id)
    .join(",");
  useEffect(() => {
    if (!pollingIds || busyLabel) return;
    let active = true;
    let timer: number | undefined;
    async function poll() {
      const results = await Promise.allSettled(
        pollingIds.split(",").map((id) => getArticle(id)),
      );
      if (!active) return;
      for (const result of results)
        if (result.status === "fulfilled") updateArticle(result.value);
      if (results.some((result) => result.status === "rejected"))
        setError(
          "진행 상태를 불러오지 못했습니다. 결과 새로고침을 눌러 주세요.",
        );
      timer = window.setTimeout(poll, 2500);
    }
    timer = window.setTimeout(poll, 2500);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [pollingIds, busyLabel, updateArticle]);

  const article = articles.find((item) => item.id === activeId);
  const draft = article ? drafts[article.id] || createDraft(article) : null;
  const working = article && draft ? draftArticle(article, draft) : null;
  const items = working ? reviewItems(working) : [];
  const editable = !!article && canReview(article);
  const dirty =
    !!article && !!draft && editable && isDraftDirty(article, draft);
  const hasUnsaved = articles.some(
    (item) =>
      canReview(item) && drafts[item.id] && isDraftDirty(item, drafts[item.id]),
  );
  // 검사 완료 조건: 영문이 빈 곳이 없고, 확인 필요 항목을 모두 확인 완료
  const issues = article?.reviewIssues ?? [];
  const pending = article && draft ? pendingIssues(article, draft) : [];
  const issuesOf = (key: string) => issues.filter((issue) => issue.key === key);
  // "다음 확인 필요" 버튼: 지금 보는 위치 다음의 미확인 문단으로 이동
  const pendingKeys = items
    .map((item) => item.key)
    .filter((key) => pending.some((issue) => issue.key === key));
  const activeIndex = items.findIndex((item) => item.key === activeKey);
  const nextPendingKey =
    pendingKeys.find(
      (key) => items.findIndex((item) => item.key === key) > activeIndex,
    ) ?? pendingKeys[0];
  const complete =
    !!items.length && items.every((item) => !item.missing) && !pending.length;
  const hasEnglish = !!article?.contentBlocks.some(
    (block) => block.type !== "image" && block.textEn,
  );
  const pendingEdits =
    article && draft
      ? reviewEdits(article, draft)
      : { blocks: [], captions: [] };
  const modifiedKeys = new Set([
    ...pendingEdits.blocks.map((edit) => `text:${edit.id}`),
    ...pendingEdits.captions.map((edit) => `image:${edit.imageId}`),
  ]);
  const busy = !!busyLabel;
  const index = articles.findIndex((item) => item.id === activeId);
  const approved = articles.filter((item) => item.status === "APPROVED");
  const publishTargets =
    publishScope === "all"
      ? approved
      : article?.status === "APPROVED"
        ? [article]
        : [];
  // 버튼이 꺼져 있을 때 왜 꺼졌는지 하단에 알려 준다
  const remaining = pending.length;
  const missing = items.filter((item) => item.missing).length;
  const footerHint = !article
    ? ""
    : !editable
      ? article.status === "APPROVED"
        ? "검사 완료된 기사입니다. 게시 범위를 고른 뒤 게시를 누르세요."
        : `${statusLabel[article.status]} 상태라 수정과 검사 완료를 할 수 없습니다.`
      : missing
        ? `영문이 비어 있는 항목이 ${missing}개 있습니다. 수정에서 영문을 채우거나 재번역해 주세요.`
        : !complete
          ? `확인 필요 항목 ${remaining}개가 남았습니다. 영문 문단 아래의 확인 완료를 모두 체크하면 검사 완료가 켜집니다.${dirty ? "" : " 체크하거나 영문을 고치면 임시저장이 켜집니다."}`
          : issues.length
            ? "확인 필요 항목을 모두 확인했습니다. 검사 완료를 누르면 이 기사를 게시할 수 있습니다."
            : "확인 필요 항목이 없습니다. 원문과 대조한 뒤 검사 완료를 누르면 이 기사를 게시할 수 있습니다.";
  // 알림은 잠깐 떴다가 4초 뒤 사라진다
  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(""), 4000);
    return () => window.clearTimeout(timer);
  }, [notice]);
  useEffect(() => {
    if (!hasUnsaved) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [hasUnsaved]);

  function mutateDraft(change: (draft: ReviewDraft) => ReviewDraft) {
    if (!article || !editable) return;
    setDrafts((current) => ({
      ...current,
      [article.id]: change(current[article.id] || createDraft(article)),
    }));
  }
  // 그 문단 줄을 대조 영역 가운데로 스크롤한다 (국문·영문이 한 줄이라 한 번만 움직이면 된다)
  function jump(key: string) {
    setActiveKey(key);
    const row = rowRefs.current.get(key);
    const pane = scrollRef.current;
    if (!row || !pane) return;
    // 위에 고정된 KOR/EN 머리글 높이만큼은 가려지므로 빼고 계산한다
    const header =
      pane.querySelector<HTMLElement>(".translation-heading-row")
        ?.offsetHeight ?? 0;
    const top =
      row.getBoundingClientRect().top -
      pane.getBoundingClientRect().top +
      pane.scrollTop -
      header -
      Math.max(0, (pane.clientHeight - header - row.clientHeight) / 2);
    pane.scrollTo({ top: Math.max(0, top), behavior: "smooth" });
  }
  function switchArticle(id: string) {
    setActiveId(id);
    setActiveKey("");
    setError("");
  }
  // 확인 필요 항목 하나를 확인 완료로 체크하거나 해제한다 (임시저장·검사 완료 때 서버에 저장)
  function toggleIssue(issueId: string, done: boolean) {
    mutateDraft((current) => ({
      ...current,
      resolved: done
        ? [...current.resolved, issueId]
        : current.resolved.filter((id) => id !== issueId),
    }));
  }
  async function save(approve: boolean) {
    if (!article || !draft || running.current) return;
    running.current = true;
    setBusyLabel(approve ? "검사 완료 처리 중" : "임시저장 중");
    setError("");
    setNotice("");
    try {
      const saved = approve
        ? await approveArticle(article, reviewEdits(article, draft))
        : await saveReviewDraft(article, reviewEdits(article, draft));
      acceptSaved(saved);
      setNotice(
        approve
          ? "검증이 완료되었습니다. 하단에서 이 기사를 게시하거나 다음 기사를 확인하세요."
          : "수정 내용과 확인 완료 체크를 임시저장했습니다. 다시 열어 이어서 작업할 수 있습니다.",
      );
    } catch (error) {
      setError(messageOf(error));
    } finally {
      running.current = false;
      setBusyLabel("");
    }
  }
  async function retranslate() {
    if (!article || !draft || running.current || !config?.configured) return;
    running.current = true;
    setBusyLabel("번역 중");
    setError("");
    setNotice("");
    let source = article;
    try {
      if (dirty) {
        source = await saveReviewDraft(source, reviewEdits(source, draft));
        acceptSaved(source);
      }
      updateArticle({ ...source, status: "TRANSLATING" });
      const value = await translateArticle(source.id, {
        expectedUpdatedAt: source.updatedAt,
        instructions: instructions.trim(),
      });
      acceptSaved(value);
      setDialog(null);
      setInstructions("");
      setActiveKey("");
      setNotice(
        "번역이 완료되었습니다. 새 번역의 확인 필요 항목을 다시 검토해 주세요.",
      );
    } catch (error) {
      setError(messageOf(error));
      const latest = await getArticle(source.id).catch(() => null);
      if (latest) updateArticle(latest);
    } finally {
      running.current = false;
      setBusyLabel("");
    }
  }
  async function publish() {
    if (running.current || !publishTargets.length) return;
    if (!confirmPublish(publishTargets.map(articleTitle))) return;
    running.current = true;
    setBusyLabel("게시 요청 중");
    setError("");
    setNotice("");
    let succeeded = 0;
    const failures: string[] = [];
    for (const target of publishTargets) {
      try {
        await publishArticle(target.id);
        succeeded++;
      } catch (error) {
        failures.push(`${articleTitle(target)}: ${messageOf(error)}`);
      }
      const latest = await getArticle(target.id).catch(() => null);
      if (latest) updateArticle(latest);
    }
    setNotice(
      `게시 요청 ${succeeded}건 접수. 게시 현황 화면에서 기사별 결과를 확인할 수 있습니다.`,
    );
    if (failures.length) setError(failures.join("\n"));
    running.current = false;
    setBusyLabel("");
  }
  function openEditor(key: string) {
    if (!article || !draft || !editable || busy) return;
    const item = items.find((item) => item.key === key);
    if (!item) return;
    setActiveKey(key);
    if (key.startsWith("text:")) {
      const id = key.slice(5);
      setEditor({
        key,
        id,
        type: "text",
        label: `${item.label} 영문 수정`,
        ko: item.ko,
        value: draft.texts[id],
        required: true,
      });
    } else {
      const id = key.slice(6);
      const image = article.images.find((image) => image.id === id)!;
      setEditor({
        key,
        id,
        type: "caption",
        label: "영문 캡션 수정",
        ko: image.captionKo || "원문 캡션 없음",
        value: draft.captions[id],
        required: !!image.captionKo?.trim(),
      });
    }
  }
  function applyEdit() {
    if (!editor) return;
    mutateDraft((current) => ({
      ...current,
      [editor.type === "text" ? "texts" : "captions"]: {
        ...current[editor.type === "text" ? "texts" : "captions"],
        [editor.id]: editor.value,
      },
    }));
    setEditor(null);
  }

  return (
    <main className="translation-workspace">
      <section className="article-switcher" aria-label="기사 선택">
        <label htmlFor="workspace-article">작업할 기사</label>
        <select
          id="workspace-article"
          disabled={busy || !articles.length}
          value={activeId}
          onChange={(event) => switchArticle(event.target.value)}
        >
          {!articles.length && <option value="">기사 없음</option>}
          {articles.map((item, idx) => (
            <option key={item.id} value={item.id}>
              {idx + 1}. {articleTitle(item)} · {statusLabel[item.status]}
              {drafts[item.id] && isDraftDirty(item, drafts[item.id])
                ? " · 수정 중"
                : ""}
            </option>
          ))}
        </select>
        <div className="article-pager">
          <button
            aria-label="이전 기사"
            disabled={busy || index <= 0}
            onClick={() => switchArticle(articles[index - 1].id)}
          >
            이전
          </button>
          <span>
            {articles.length ? index + 1 : 0} / {articles.length}
          </span>
          <button
            aria-label="다음 기사"
            disabled={busy || index < 0 || index >= articles.length - 1}
            onClick={() => switchArticle(articles[index + 1].id)}
          >
            다음
          </button>
        </div>
      </section>
      {error && (
        <p className="error preserve-lines" role="alert">
          {error}
        </p>
      )}
      {notice && (
        <p className="toast" role="status">
          {notice}
        </p>
      )}
      {loading && (
        <div className="workspace-loading" role="status">
          <span className="loading-spinner" />
          기사를 불러오는 중…
        </div>
      )}
      {!loading && !article && (
        <div className="empty-state">
          작업할 기사가 없습니다. 수집 화면에서 기사를 선택하고 번역·검증 시작을
          눌러 주세요.
        </div>
      )}
      {article && draft && working && (
        <>
          <div className="workspace-article-meta">
            <span className="status-badge">{statusLabel[article.status]}</span>
            <a href={article.sourceUrl} target="_blank" rel="noreferrer">
              원문 기사
            </a>
            {article.publishedUrl && (
              <a href={article.publishedUrl} target="_blank" rel="noreferrer">
                게시된 기사 보기
              </a>
            )}
            <span className="hint">
              {dirty ? "저장되지 않은 변경 있음" : "저장된 내용"} · 모델{" "}
              {config?.model || "확인 중"}
            </span>
          </div>
          {config && !config.configured && (
            <p className="hint">
              번역 연결이 설정되지 않았습니다. 저장된 번역의 검증·수정은 계속
              진행할 수 있습니다.
            </p>
          )}
          {/* 국문·영문 대조: 문단마다 한 줄(왼쪽 국문, 오른쪽 영문)에 놓여 함께 스크롤된다 */}
          <section
            className="translation-grid"
            aria-label="국문·영문 대조"
            aria-busy={busyLabel.includes("번역")}
          >
            <div className="translation-scroll" ref={scrollRef}>
              <div className="translation-row translation-heading-row">
                <header className="language-heading">
                  <h2>
                    KOR <span>국문 원문</span>
                  </h2>
                </header>
                <header className="language-heading">
                  <h2>
                    EN <span>영문 번역</span>
                  </h2>
                  <div className="language-heading-tools">
                    {editable && (
                      <span className="hint">문구를 누르면 수정</span>
                    )}
                    {nextPendingKey && (
                      <button
                        className="issue-jump"
                        onClick={() => jump(nextPendingKey)}
                      >
                        확인 필요 {pending.length}개 · 다음 위치
                      </button>
                    )}
                  </div>
                </header>
              </div>
              <div
                className="translation-rows"
                style={{ fontSize: `${fontSize}px`, lineHeight }}
              >
                {working.contentBlocks.map((block, blockIndex) => {
                  const key =
                    block.type === "image"
                      ? `image:${block.imageId}`
                      : `text:${block.id}`;
                  const item = items.find((item) => item.key === key)!;
                  const heading = `${blockIndex + 1}. ${item?.label}`;
                  const segmentIssues = issuesOf(key);
                  const segmentPending = segmentIssues.filter(
                    (issue) => !draft.resolved.includes(issue.id),
                  ).length;
                  const edited = modifiedKeys.has(key);
                  const image =
                    block.type === "image"
                      ? working.images.find(
                          (image) => image.id === block.imageId,
                        )
                      : null;
                  const link =
                    block.type !== "image" && block.href ? (
                      <a
                        className="segment-link"
                        href={block.href}
                        target="_blank"
                        rel="noreferrer"
                      >
                        링크: {block.href}
                      </a>
                    ) : null;
                  return (
                    <div
                      key={`${key}-${blockIndex}`}
                      ref={(node) => {
                        if (node) rowRefs.current.set(key, node);
                        else rowRefs.current.delete(key);
                      }}
                      className={`translation-row ${activeKey === key ? "is-active" : ""} ${segmentPending ? "has-issue" : ""}`}
                    >
                      {/* 왼쪽: 국문 원문 */}
                      <section className="translation-segment">
                        <div className="segment-heading">
                          <span>{heading}</span>
                        </div>
                        {block.type === "image" ? (
                          image && (
                            <>
                              <img
                                src={image.url}
                                alt={image.captionKo || "기사 이미지"}
                              />
                              <p className="segment-caption">
                                {image.captionKo || "캡션 없음"}
                              </p>
                            </>
                          )
                        ) : (
                          <p
                            className={
                              block.type === "title" ? "segment-title" : ""
                            }
                          >
                            {block.textKo}
                          </p>
                        )}
                        {link}
                      </section>
                      {/* 오른쪽: 영문 번역과 이 문단의 확인 필요 항목 */}
                      <section
                        className={`translation-segment ${edited ? "is-edited" : ""}`}
                      >
                        <div className="segment-heading">
                          <span>{heading}</span>
                          {segmentIssues.length > 0 && (
                            <span
                              className={
                                segmentPending
                                  ? "issue-pending"
                                  : "check-complete"
                              }
                            >
                              {segmentPending
                                ? `확인 필요 ${segmentPending}`
                                : "확인 완료"}
                            </span>
                          )}
                        </div>
                        {block.type === "image" ? (
                          image && (
                            <>
                              <img
                                src={image.url}
                                alt={image.captionEn || "기사 이미지"}
                              />
                              <p className="segment-caption">
                                {image.captionEn ||
                                  (image.captionKo
                                    ? "캡션 번역 전"
                                    : "캡션 없음")}
                              </p>
                              {editable && (
                                <button
                                  className="segment-edit-button"
                                  disabled={busy}
                                  onClick={() => openEditor(key)}
                                >
                                  캡션 수정
                                </button>
                              )}
                            </>
                          )
                        ) : editable ? (
                          <button
                            className={`segment-text-button ${block.type === "title" ? "segment-title" : ""}`}
                            disabled={busy}
                            aria-label={`${item.label} 영문 수정`}
                            onClick={() => openEditor(key)}
                          >
                            {block.textEn || "번역이 필요합니다"}
                          </button>
                        ) : (
                          <p
                            className={
                              block.type === "title" ? "segment-title" : ""
                            }
                          >
                            {block.textEn || "번역 전"}
                          </p>
                        )}
                        {link}
                        {segmentIssues.length > 0 && (
                          <ul className="segment-issues" aria-label="확인 필요">
                            {segmentIssues.map((issue) => {
                              const done = draft.resolved.includes(issue.id);
                              return (
                                <li
                                  key={issue.id}
                                  className={done ? "is-resolved" : ""}
                                >
                                  <strong>
                                    {done ? "✓ 확인 완료" : "⚠ 확인 필요"}
                                  </strong>
                                  <p>{issue.reason}</p>
                                  <label className="inline-check">
                                    <input
                                      type="checkbox"
                                      checked={done}
                                      disabled={!editable || busy}
                                      onChange={(event) =>
                                        toggleIssue(
                                          issue.id,
                                          event.target.checked,
                                        )
                                      }
                                    />{" "}
                                    확인 완료
                                  </label>
                                </li>
                              );
                            })}
                          </ul>
                        )}
                      </section>
                    </div>
                  );
                })}
              </div>
            </div>
            {busyLabel.includes("번역") && (
              <div className="translation-overlay" role="status">
                <span className="loading-spinner" />
                <strong>{busyLabel}</strong>
                <p>제목·본문·이미지 캡션을 번역하고 있습니다.</p>
              </div>
            )}
          </section>
          <footer className="workspace-footer">
            <div className="footer-left">
              <button disabled={busy} onClick={() => setDialog("preview")}>
                미리보기
              </button>
              <button
                disabled={!canTranslate(article) || busy || !config?.configured}
                onClick={() => {
                  setInstructions("");
                  setDialog("retranslate");
                }}
              >
                {hasEnglish ? "재번역" : "번역 시작"}
              </button>
            </div>
            <div className="footer-right">
              {dirty && (
                <button
                  disabled={busy}
                  onClick={() => {
                    setDrafts((current) => {
                      const next = { ...current };
                      delete next[article.id];
                      return next;
                    });
                    setError("");
                  }}
                >
                  변경 취소
                </button>
              )}
              <button
                disabled={!editable || !dirty || busy}
                title={editable && !dirty ? "바뀐 내용이 없습니다." : undefined}
                onClick={() => save(false)}
              >
                임시저장
              </button>
              <button
                className="primary-button"
                disabled={!editable || !complete || busy}
                title={
                  editable && !complete
                    ? missing
                      ? `영문이 비어 있는 항목이 ${missing}개 있습니다.`
                      : `확인 필요 항목 ${remaining}개가 남았습니다.`
                    : undefined
                }
                onClick={() => save(true)}
              >
                검사 완료
              </button>
              <span className="footer-divider" aria-hidden="true" />
              <label htmlFor="publish-scope">게시 범위</label>
              <select
                id="publish-scope"
                value={publishScope}
                disabled={busy}
                onChange={(event) => setPublishScope(event.target.value)}
              >
                <option value="current">이 기사만</option>
                <option value="all">
                  전체 기사 중 검증 완료 ({approved.length}건)
                </option>
              </select>
              <button
                className="publish-button"
                disabled={busy || !publishTargets.length}
                title={
                  publishTargets.length
                    ? undefined
                    : "검사 완료된 기사만 게시할 수 있습니다."
                }
                onClick={publish}
              >
                게시 ({publishTargets.length}건)
              </button>
            </div>
            <div className="footer-help">
              <span className="footer-count">
                {issues.length
                  ? `확인 필요 ${issues.length - pending.length}/${issues.length} 완료`
                  : "확인 필요 없음"}
              </span>
              <span role="status">{footerHint}</span>
            </div>
          </footer>
        </>
      )}
      {editor && (
        <WorkspaceDialog title={editor.label} onClose={() => setEditor(null)}>
          <h3>국문 원문</h3>
          <p className="editor-source">{editor.ko}</p>
          <label htmlFor="segment-editor">영문 문구</label>
          <textarea
            id="segment-editor"
            autoFocus
            rows={8}
            maxLength={editor.type === "caption" ? 10000 : 100000}
            value={editor.value}
            onChange={(event) =>
              setEditor((current) =>
                current ? { ...current, value: event.target.value } : null,
              )
            }
          />
          {issuesOf(editor.key).length > 0 && (
            <ul className="segment-issues" aria-label="이 문단의 확인 필요">
              {issuesOf(editor.key).map((issue) => (
                <li key={issue.id}>{issue.reason}</li>
              ))}
            </ul>
          )}
          <p className="hint">
            수정 내용은 임시저장 또는 검사 완료 시 서버에 저장됩니다. 확인 필요
            항목은 문단 아래에서 확인 완료를 체크해 주세요.
          </p>
          <div className="dialog-actions">
            <button onClick={() => setEditor(null)}>취소</button>
            <button
              className="primary-button"
              disabled={editor.required && !editor.value.trim()}
              onClick={applyEdit}
            >
              수정 적용
            </button>
          </div>
        </WorkspaceDialog>
      )}
      {dialog === "preview" && working && (
        <WorkspaceDialog
          title="게시 미리보기"
          wide
          onClose={() => setDialog(null)}
        >
          {dirty && (
            <p className="hint">
              아직 저장하지 않은 수정 내용이 포함된 미리보기입니다.
            </p>
          )}
          <ArticlePreview article={working} />
        </WorkspaceDialog>
      )}
      {viewSettingsOpen && (
        <WorkspaceDialog
          title="보기 설정"
          onClose={() => setViewSettingsOpen(false)}
        >
          <label htmlFor="workspace-font">글자 크기 ({fontSize}px)</label>
          <input
            id="workspace-font"
            type="range"
            min={16}
            max={24}
            value={fontSize}
            onChange={(event) => setFontSize(Number(event.target.value))}
          />
          <label htmlFor="workspace-line-height">줄 간격</label>
          <select
            id="workspace-line-height"
            value={lineHeight}
            onChange={(event) => setLineHeight(event.target.value)}
          >
            <option value="1.5">좁게</option>
            <option value="1.8">보통</option>
            <option value="2.1">넓게</option>
          </select>
          <p className="hint">
            원문과 영문은 문단마다 한 줄에 나란히 놓여 함께 스크롤됩니다.
          </p>
        </WorkspaceDialog>
      )}
      {dialog === "retranslate" && article && (
        <WorkspaceDialog
          title={hasEnglish ? "추가 지침으로 재번역" : "기사 번역"}
          onClose={() => {
            if (!busy) setDialog(null);
          }}
        >
          <label htmlFor="retranslation-instructions">추가 번역 지침</label>
          <textarea
            id="retranslation-instructions"
            rows={5}
            maxLength={4000}
            disabled={busy}
            value={instructions}
            onChange={(event) => setInstructions(event.target.value)}
            placeholder="예: 기관명은 공식 영문명을 사용하고, 문장을 짧게 작성해 주세요."
          />
          <p className="hint">
            수정 내용이 있으면 먼저 임시저장합니다. 새 번역이 성공하면 기존
            번역을 교체하고 확인 필요 항목을 새로 만듭니다.
          </p>
          {error && (
            <p role="alert" className="error">
              {error}
            </p>
          )}
          <div className="dialog-actions">
            <button disabled={busy} onClick={() => setDialog(null)}>
              취소
            </button>
            <button
              className="primary-button"
              disabled={
                busy ||
                !config?.configured ||
                (hasEnglish && !instructions.trim())
              }
              onClick={retranslate}
            >
              {busy ? "번역 중…" : "번역 실행"}
            </button>
          </div>
        </WorkspaceDialog>
      )}
    </main>
  );
}
