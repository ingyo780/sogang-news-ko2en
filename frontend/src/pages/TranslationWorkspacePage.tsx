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
  updateSourceDate,
  updateArticleCategory,
  translationSnapshot,
  shouldStopTranslationBatch,
} from "../api/articles";
import type { TranslationConfiguration } from "../api/articles";
import type { Article, ReviewEntity, ArticleCategory } from "../types";
import CategoryTabs from "../components/CategoryTabs";
import {
  categoryLabels,
  filterCategory,
  knownCategories,
} from "../utils/articleCategory";
import type { CategoryFilter } from "../utils/articleCategory";
import ArticlePreview from "../components/ArticlePreview";
import WorkspaceDialog from "../components/WorkspaceDialog";
import ReviewIssueCard from "../components/ReviewIssueCard";
import ReviewCheckCard from "../components/ReviewCheckCard";
import ErrorNotice from "../components/ErrorNotice";
import SourceDateDialog from "../components/SourceDateDialog";
import { ApiError, asApiError } from "../utils/apiError";
import type { ErrorContext } from "../utils/errorGuides";
import {
  articleTitle,
  createDraft,
  draftArticle,
  isDraftDirty,
  reviewEdits,
  reviewItems,
  applyDraftChange,
  draftReviewChecks,
  reviewProgress,
  completionDraft,
} from "../utils/reviewWorkspace";
import type { ReviewDraft } from "../utils/reviewWorkspace";
import type { ReviewCheck } from "../../../backend/src/review/review-checks.ts";
import { statusLabel } from "../utils/articleStatus";
import { confirmPublish } from "../utils/confirmPublish";
import {
  mapConcurrent,
  readTranslationSelection,
  readTranslationSettings,
} from "../utils/translationSelection";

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
  const ids = useMemo(() => readTranslationSelection(params), [params]);
  const autoStart = params.get("start") === "1";
  const selectionSettings = useMemo(
    () => readTranslationSettings(params),
    [params],
  );
  return (
    <TranslationWorkspace
      key={`${ids.join(",")}:${autoStart}`}
      ids={ids}
      autoStart={autoStart}
      selectionSettings={selectionSettings}
    />
  );
}

function TranslationWorkspace({
  ids,
  autoStart,
  selectionSettings,
}: {
  ids: string[];
  autoStart: boolean;
  selectionSettings: import("../api/articles").TranslationSnapshot;
}) {
  const [articles, setArticles] = useState<Article[]>([]);
  const [activeId, setActiveId] = useState("");
  const [drafts, setDrafts] = useState<Record<string, ReviewDraft>>({});
  const [config, setConfig] = useState<TranslationConfiguration | null>(null);
  const [loading, setLoading] = useState(true);
  const [busyLabel, setBusyLabel] = useState("");
  const [error, setError] = useState<ApiError | string>("");
  const [serverChecks, setServerChecks] = useState<
    Record<string, ReviewCheck[]>
  >({});
  const [publicationErrors, setPublicationErrors] = useState<
    { id: string; title: string; error: ApiError }[]
  >([]);
  const [sourceDateOpen, setSourceDateOpen] = useState(false);
  const [categoryFilter, setCategoryFilter] = useState<CategoryFilter>("ALL");
  const [categoryOpen, setCategoryOpen] = useState(false);
  const [categoryValue, setCategoryValue] = useState<ArticleCategory>("NEWS");
  const [categoryError, setCategoryError] = useState<ApiError | null>(null);
  const [errorContext, setErrorContext] = useState<ErrorContext>("review");
  const [conflict, setConflict] = useState<Article | null>(null);
  const [backup, setBackup] = useState<{
    articleId: string;
    text: string;
  } | null>(() => {
    try {
      const value = JSON.parse(
        localStorage.getItem("sogang.review-backup.v1") ?? "null",
      );
      return typeof value?.articleId === "string" &&
        typeof value?.text === "string"
        ? value
        : null;
    } catch {
      return null;
    }
  });
  const [backupOpen, setBackupOpen] = useState(false);
  const [notice, setNotice] = useState("");
  const [activeKey, setActiveKey] = useState("");
  const [editor, setEditor] = useState<Editor | null>(null);
  const [dialog, setDialog] = useState<
    "preview" | "retranslate" | "names" | "guidelines" | null
  >(null);
  const [entityEditor, setEntityEditor] = useState<{
    id: string;
    value: string;
  } | null>(null);
  const [undo, setUndo] = useState<{
    articleId: string;
    draft: ReviewDraft;
    label: string;
  } | null>(null);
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
      setServerChecks((current) => ({ ...current, [value.id]: [] }));
      setUndo(null);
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
        const results = await mapConcurrent(targets, getArticle);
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
        let stoppedOnServiceError = false;
        for (const [index, article] of pending.entries()) {
          if (!active) break;
          setBusyLabel(`${index + 1}/${pending.length}건 번역 중`);
          updateArticle({ ...article, status: "TRANSLATING" });
          try {
            let request = translationRequests.current.get(article.id);
            if (!request) {
              request = translateArticle(article.id, {
                expectedUpdatedAt: article.updatedAt,
                ...(selectionSettings.translationCredentialId
                  ? selectionSettings
                  : translationSnapshot(configuration)),
              });
              translationRequests.current.set(article.id, request);
            }
            const translated = await request;
            if (active) updateArticle(translated);
          } catch (error) {
            const failure = asApiError(error);
            if (active)
              setError(
                new ApiError(
                  failure.code,
                  `${articleTitle(article)}: ${messageOf(error)}`,
                  failure.status,
                  failure.checks,
                  failure.validationReason,
                ),
              );
            const latest = await getArticle(article.id).catch(() => null);
            if (active && latest) updateArticle(latest);
            if (shouldStopTranslationBatch(failure.code)) {
              stoppedOnServiceError = true;
              break;
            }
          }
        }
        if (active)
          setNotice(
            stoppedOnServiceError
              ? "번역을 중단했습니다. 표시된 오류를 해결한 뒤 남은 기사를 다시 번역해 주세요."
              : "번역 처리를 마쳤습니다. 처리 상태와 오류를 확인하고 원문과 영문을 검토해 주세요.",
          );
      } catch (error) {
        if (active) setError(asApiError(error));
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
  }, [ids, autoStart, updateArticle, selectionSettings]);

  useEffect(() => {
    const refresh = () => {
      if (!running.current)
        void getTranslationConfiguration()
          .then(setConfig)
          .catch(() => undefined);
    };
    window.addEventListener("focus", refresh);
    window.addEventListener("sogang:translation-settings", refresh);
    return () => {
      window.removeEventListener("focus", refresh);
      window.removeEventListener("sogang:translation-settings", refresh);
    };
  }, []);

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
  const issues = article?.reviewIssues ?? [];
  const localChecks = article && draft ? draftReviewChecks(article, draft) : [];
  const checks = [
    ...new Map(
      [
        ...localChecks,
        ...(article ? (serverChecks[article.id] ?? []) : []),
      ].map((check) => [check.id, check]),
    ).values(),
  ];
  const progress =
    article && draft
      ? reviewProgress(article, draft, checks)
      : { approved: false, resolved: 0, total: 0, failures: [] };
  const blockersOf = (issueId: string) =>
    progress.failures.filter((check) => check.issueId === issueId);
  const issueDone = (issueId: string) =>
    !!draft?.resolved.includes(issueId) && !blockersOf(issueId).length;
  const pending = issues.filter((issue) => !issueDone(issue.id));
  const issuesOf = (key: string) => issues.filter((issue) => issue.key === key);
  const labelFor = (key: string) =>
    items.find((item) => item.key === key)?.label ?? key;
  const reviewRows = [
    ...issues.map((issue) => ({
      id: issue.id,
      key: issue.key,
      issue,
      check: null as ReviewCheck | null,
    })),
    ...checks
      .filter(
        (check) =>
          !issues.some((issue) => issue.id === check.issueId) &&
          !["category", "source-date"].includes(check.id),
      )
      .map((check) => ({ id: check.id, key: check.key, issue: null, check })),
  ].sort(
    (a, b) =>
      items.findIndex((item) => item.key === a.key) -
      items.findIndex((item) => item.key === b.key),
  );
  // "다음 확인 필요" 버튼: 지금 보는 위치 다음의 미확인 문단으로 이동
  const pendingKeys = items
    .map((item) => item.key)
    .filter(
      (key) =>
        pending.some((issue) => issue.key === key) ||
        progress.failures.some((check) => check.key === key),
    );
  const activeIndex = items.findIndex((item) => item.key === activeKey);
  const nextPendingKey =
    pendingKeys.find(
      (key) => items.findIndex((item) => item.key === key) > activeIndex,
    ) ?? pendingKeys[0];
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
  const visibleArticles = filterCategory(articles, categoryFilter);
  const index = visibleArticles.findIndex((item) => item.id === activeId);
  const approved = visibleArticles.filter((item) => item.status === "APPROVED");
  const publishTargets =
    publishScope === "all"
      ? approved
      : article?.status === "APPROVED"
        ? [article]
        : [];
  // 버튼이 꺼져 있을 때 왜 꺼졌는지 하단에 알려 준다
  const footerHint = !article
    ? ""
    : !editable
      ? article.status === "APPROVED"
        ? "전체 확인과 저장·승인이 완료됐습니다. 이 기사를 게시할 수 있습니다."
        : `${statusLabel[article.status]} 상태라 수정과 전체 확인 완료를 할 수 없습니다.`
      : progress.failures.length
        ? progress.failures[0].message
        : "원문과 번역을 대조한 뒤 전체 확인 완료를 누르세요. 확인 항목을 모두 체크하고 저장·승인하면 이 기사를 게시할 수 있습니다.";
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
    setServerChecks((current) => ({ ...current, [article.id]: [] }));
    setUndo(null);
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
  function fixCheck(check: ReviewCheck) {
    if (check.action === "category") openCategory();
    else if (check.action === "date") setSourceDateOpen(true);
    else if (check.action === "name") {
      const entity = draft?.entities.find(
        (entity) => entity.id === check.entityId,
      );
      if (entity) openEntityEditor(entity);
    } else if (check.action === "edit") {
      jump(check.key);
      openEditor(check.key);
    } else void refreshCurrent();
  }
  function switchArticle(id: string) {
    setCategoryOpen(false);
    setSourceDateOpen(false);
    setCategoryError(null);
    setUndo(null);
    setEntityEditor(null);
    setActiveId(id);
    setActiveKey("");
    setError("");
  }
  // 확인 필요 항목 하나를 확인 완료로 체크하거나 해제한다 (임시저장·전체 확인 완료 때 서버에 저장)
  function toggleIssue(issueId: string, done: boolean) {
    mutateDraft((current) => ({
      ...current,
      resolved: done
        ? [...new Set([...current.resolved, issueId])]
        : current.resolved.filter((id) => id !== issueId),
    }));
  }
  async function completeAllIssues() {
    if (!article || !draft || !editable || running.current) return;
    const candidate = completionDraft(article, draft);
    const failures = draftReviewChecks(article, candidate).filter(
      (check) => !check.resolved,
    );
    if (failures.length) {
      setErrorContext("review");
      setError(new ApiError(failures[0].code, failures[0].message));
      jump(failures[0].key);
      return;
    }
    await save(true, candidate);
  }
  function openEntityEditor(entity: ReviewEntity) {
    setEntityEditor({
      id: entity.id,
      value:
        entity.canonicalEn ??
        entity.occurrences.find((occurrence) => occurrence.role === "name")
          ?.text ??
        "",
    });
    setError("");
  }
  function applyEntityEdit() {
    if (!article || !draft || !entityEditor) return;
    try {
      const next = applyDraftChange(article, draft, {
        entityId: entityEditor.id,
        textEn: entityEditor.value,
      });
      mutateDraft(() => next);
      setUndo({ articleId: article.id, draft, label: "명칭 일괄 수정" });
      if (editor)
        setEditor({
          ...editor,
          value:
            editor.type === "text"
              ? next.texts[editor.id]
              : next.captions[editor.id],
        });
      setEntityEditor(null);
      setNotice(
        "연결된 명칭을 함께 수정했습니다. 수정된 항목을 확인해 주세요.",
      );
    } catch (error) {
      setError(asApiError(error));
    }
  }
  async function save(approve: boolean, sourceDraft = draft) {
    setErrorContext("review");
    if (!article || !sourceDraft || running.current) return;
    running.current = true;
    setBusyLabel(approve ? "전체 확인 완료 처리 중" : "임시저장 중");
    setError("");
    setNotice("");
    try {
      const saved = approve
        ? await approveArticle(article, reviewEdits(article, sourceDraft))
        : await saveReviewDraft(article, reviewEdits(article, sourceDraft));
      acceptSaved(saved);
      if (approve) setPublishScope("current");
      setNotice(
        approve
          ? "전체 확인과 저장·승인이 완료됐습니다. 하단의 게시 버튼으로 이 기사를 게시할 수 있습니다."
          : "수정 내용과 확인 완료 체크를 임시저장했습니다. 다시 열어 이어서 작업할 수 있습니다.",
      );
    } catch (error) {
      const failure = asApiError(error);
      setError(failure);
      if (approve)
        setServerChecks((current) => ({
          ...current,
          [article.id]: failure.checks,
        }));
    } finally {
      running.current = false;
      setBusyLabel("");
    }
  }
  async function retranslate() {
    setErrorContext("translation");
    if (!article || !draft || running.current) return;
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
        ...translationSnapshot(await getTranslationConfiguration()),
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
      setError(asApiError(error));
      const latest = await getArticle(source.id).catch(() => null);
      if (latest) updateArticle(latest);
    } finally {
      running.current = false;
      setBusyLabel("");
    }
  }
  async function publish() {
    setErrorContext("publication");
    if (running.current || !publishTargets.length) return;
    if (
      !confirmPublish(
        publishTargets.map(articleTitle),
        publishTargets.map(
          (item) => categoryLabels[item.category ?? "UNKNOWN"],
        ),
      )
    )
      return;
    running.current = true;
    setBusyLabel("게시 요청 중");
    setError("");
    setPublicationErrors([]);
    setNotice("");
    let succeeded = 0;
    const failures: typeof publicationErrors = [];
    for (const target of publishTargets) {
      try {
        await publishArticle(target.id);
        succeeded++;
      } catch (error) {
        failures.push({
          id: target.id,
          title: articleTitle(target),
          error: asApiError(error),
        });
      }
      const latest = await getArticle(target.id).catch(() => null);
      if (latest) updateArticle(latest);
    }
    setNotice(
      `게시 요청 ${succeeded}건 접수. 게시 현황 화면에서 기사별 결과를 확인할 수 있습니다.`,
    );
    setPublicationErrors(failures);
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
    if (!editor || !article || !draft) return;
    try {
      const next = applyDraftChange(article, draft, {
        key: editor.key,
        value: editor.value,
      });
      mutateDraft(() => next);
      setUndo({ articleId: article.id, draft, label: "영문 수정" });
      setEditor(null);
      setError("");
    } catch (error) {
      setError(asApiError(error));
    }
  }

  const editorPreview = (() => {
    if (!editor || !article || !draft) return null;
    try {
      const next = applyDraftChange(article, draft, {
        key: editor.key,
        value: editor.value,
      });
      return {
        error: "",
        changed: next.entities.filter(
          (entity) =>
            entity.canonicalEn !==
            draft.entities.find((old) => old.id === entity.id)?.canonicalEn,
        ),
      };
    } catch (error) {
      return { error: messageOf(error), changed: [] };
    }
  })();
  const editingEntity = draft?.entities.find(
    (entity) => entity.id === entityEditor?.id,
  );

  async function refreshCurrent() {
    if (!article || !draft || running.current) return;
    try {
      const latest = await getArticle(article.id);
      const sameText = reviewItems(draftArticle(article, draft)).every(
        (item) =>
          reviewItems(latest).find((other) => other.key === item.key)?.en ===
          item.en,
      );
      const sameChecks = latest.reviewIssues.every(
        (issue) => issue.resolved === draft.resolved.includes(issue.id),
      );
      if (!dirty || (sameText && sameChecks)) {
        acceptSaved(latest);
        setError("");
        setNotice("최신 저장 상태를 확인했습니다.");
      } else if (latest.updatedAt === article.updatedAt) {
        setError("");
        setNotice(
          "저장된 기사는 변경되지 않았습니다. 현재 초안을 이어서 검토하세요.",
        );
      } else setConflict(latest);
    } catch (error) {
      setError(asApiError(error));
    }
  }
  async function saveSourceDate(date: string) {
    if (!article || !draft || running.current) return;
    running.current = true;
    setBusyLabel("원문 게시일 저장 중");
    let source = article;
    try {
      if (dirty) {
        source = await saveReviewDraft(source, reviewEdits(source, draft));
        acceptSaved(source);
      }
      const saved = await updateSourceDate(source, date);
      acceptSaved(saved);
      setSourceDateOpen(false);
      setError("");
      setPublicationErrors((current) =>
        current.filter((item) => item.id !== saved.id),
      );
      setNotice(
        source.publishedAt &&
          Date.parse(source.publishedAt) === Date.parse(date)
          ? "원문 게시일이 동일하여 날짜를 변경하지 않았습니다."
          : "원문 게시일을 저장했습니다. 검토 후 다시 전체 확인 완료해 주세요.",
      );
    } finally {
      running.current = false;
      setBusyLabel("");
    }
  }

  function openCategory(id = article?.id) {
    const target = articles.find((item) => item.id === id);
    if (!target) return;
    switchArticle(target.id);
    setCategoryValue(target.category === "UNKNOWN" ? "NEWS" : target.category);
    setCategoryError(null);
    setCategoryOpen(true);
  }
  async function saveCategory() {
    if (!article || !draft || running.current) return;
    running.current = true;
    setBusyLabel("기사 분류 저장 중");
    setCategoryError(null);
    try {
      let source = article;
      if (dirty) {
        source = await saveReviewDraft(source, reviewEdits(source, draft));
        acceptSaved(source);
      }
      const saved = await updateArticleCategory(source, categoryValue);
      acceptSaved(saved);
      setCategoryFilter("ALL");
      setCategoryOpen(false);
      setPublicationErrors((old) => old.filter((item) => item.id !== saved.id));
      setNotice(
        source.category === saved.category
          ? "분류가 동일하여 변경하지 않았습니다."
          : "기사 분류를 저장했습니다. 검토 후 다시 전체 확인 완료해 주세요.",
      );
    } catch (error) {
      setCategoryError(asApiError(error));
    } finally {
      running.current = false;
      setBusyLabel("");
    }
  }
  return (
    <main className="translation-workspace">
      <CategoryTabs
        articles={articles}
        value={categoryFilter}
        disabled={busy}
        onChange={(value) => {
          setCategoryFilter(value);
          const visible = filterCategory(articles, value);
          if (!visible.some((item) => item.id === activeId))
            switchArticle(visible[0]?.id ?? "");
        }}
      />
      <section className="article-switcher" aria-label="기사 선택">
        <label htmlFor="workspace-article">작업할 기사</label>
        <select
          id="workspace-article"
          disabled={busy || !visibleArticles.length}
          value={activeId}
          onChange={(event) => switchArticle(event.target.value)}
        >
          {!visibleArticles.length && <option value="">기사 없음</option>}
          {visibleArticles.map((item, idx) => (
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
            onClick={() => switchArticle(visibleArticles[index - 1].id)}
          >
            이전
          </button>
          <span>
            {visibleArticles.length ? index + 1 : 0} / {visibleArticles.length}
          </span>
          <button
            aria-label="다음 기사"
            disabled={busy || index < 0 || index >= visibleArticles.length - 1}
            onClick={() => switchArticle(visibleArticles[index + 1].id)}
          >
            다음
          </button>
        </div>
      </section>
      {error && (
        <ErrorNotice
          error={error}
          context={errorContext}
          articleId={article?.id}
          onRefresh={refreshCurrent}
          onReview={() => {
            if (nextPendingKey) jump(nextPendingKey);
            else setDialog("names");
          }}
          onSourceDate={() => setSourceDateOpen(true)}
          onCategory={() => openCategory()}
        />
      )}
      {!!publicationErrors.length && (
        <ul className="publication-errors">
          {publicationErrors.map((failure) => (
            <li key={failure.id}>
              <strong>{failure.title}</strong>
              <ErrorNotice
                error={failure.error}
                context="publication"
                articleId={failure.id}
                onCategory={() => openCategory(failure.id)}
                onSourceDate={() => {
                  switchArticle(failure.id);
                  setSourceDateOpen(true);
                }}
                onReview={() => switchArticle(failure.id)}
                onRefresh={() => {
                  void getArticle(failure.id)
                    .then(updateArticle)
                    .catch((error) => setError(asApiError(error)));
                }}
              />
            </li>
          ))}
        </ul>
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
          {articles.length
            ? "선택한 분류에 기사가 없습니다. 전체 또는 다른 분류를 선택하세요."
            : "작업할 기사가 없습니다. 수집 화면에서 기사를 선택하고 번역·검증 시작을 눌러 주세요."}
        </div>
      )}
      {article && draft && working && (
        <>
          <div className="workspace-article-meta">
            <span className="status-badge">{statusLabel[article.status]}</span>
            <a href={article.sourceUrl} target="_blank" rel="noreferrer">
              원문 기사
            </a>
            {backup?.articleId === article.id && (
              <button
                className="metadata-button"
                onClick={() => setBackupOpen(true)}
              >
                보관한 초안
              </button>
            )}
            {article.publishedUrl && (
              <a href={article.publishedUrl} target="_blank" rel="noreferrer">
                게시된 기사 보기
              </a>
            )}
            <span className="hint">
              {dirty ? "저장되지 않은 변경 있음" : "저장된 내용"} · 새 번역 모델{" "}
              {config?.model || "확인 중"}
            </span>
          </div>
          {config && !config.configured && (
            <p className="hint">
              수집 화면에서 API 키와 모델을 연결해 주세요. 저장된 번역의
              검증·수정은 계속 진행할 수 있습니다.
            </p>
          )}
          {article.translationModel && (
            <p className="hint">
              저장된 번역: {article.translationProvider} ·{" "}
              {article.translationModel}
              {article.translatedAt
                ? ` · ${new Date(article.translatedAt).toLocaleString("ko-KR", { timeZone: "Asia/Seoul" })} (한국 시간)`
                : ""}
            </p>
          )}
          {/* 국문·영문 대조: 문단마다 한 줄(왼쪽 국문, 오른쪽 영문)에 놓여 함께 스크롤된다 */}
          <div className="review-columns">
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
                        {/* 중앙: 영문 번역 */}
                        <section
                          className={`translation-segment ${edited ? "is-edited" : ""}`}
                        >
                          <div className="segment-heading">
                            <span>{heading}</span>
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
            <aside className="review-sidebar" aria-label="확인 필요 항목">
              <header className="review-sidebar-heading">
                <h2>확인 필요 항목</h2>
                <div className="language-heading-tools">
                  <span className="hint">
                    확인 {progress.resolved}/{progress.total}
                  </span>
                  {nextPendingKey && (
                    <button
                      className="issue-jump"
                      onClick={() => jump(nextPendingKey)}
                    >
                      다음 확인 필요
                    </button>
                  )}
                  <button
                    disabled={!editable || busy}
                    title="확인 항목 체크·최종 검사·저장·승인을 함께 처리합니다."
                    onClick={completeAllIssues}
                  >
                    {progress.approved ? "전체 확인 완료됨" : "전체 확인 완료"}
                  </button>
                  <button
                    disabled={!draft.entities.length}
                    onClick={() => setDialog("names")}
                  >
                    명칭 {draft.entities.length}개
                  </button>
                  <button
                    aria-label="확인 필요 지침"
                    onClick={() => setDialog("guidelines")}
                  >
                    지침
                  </button>
                </div>
              </header>
              <div className="review-sidebar-scroll">
                <section
                  className="review-metadata-card"
                  aria-label="기사 분류 확인"
                >
                  <h3>
                    {checks.find((check) => check.id === "category")?.resolved
                      ? "✓"
                      : "⚠"}{" "}
                    기사 분류
                  </h3>
                  <p>{categoryLabels[article.category ?? "UNKNOWN"]}</p>
                  {!categoryOpen && (
                    <button
                      disabled={
                        busy ||
                        ![
                          "COLLECTED",
                          "IN_REVIEW",
                          "NEEDS_CONFIRMATION",
                          "TRANSLATION_FAILED",
                          "APPROVED",
                          "UPLOAD_FAILED",
                        ].includes(article.status)
                      }
                      onClick={() => openCategory()}
                    >
                      분류 확인·수정
                    </button>
                  )}
                  {categoryOpen && (
                    <div className="metadata-editor">
                      <a
                        href={article.sourceUrl}
                        target="_blank"
                        rel="noreferrer"
                      >
                        원문에서 분류 확인
                      </a>
                      <label>
                        기사 분류
                        <select
                          value={categoryValue}
                          disabled={busy}
                          onChange={(event) =>
                            setCategoryValue(
                              event.target.value as ArticleCategory,
                            )
                          }
                        >
                          {knownCategories.map((value) => (
                            <option key={value} value={value}>
                              {categoryLabels[value]}
                            </option>
                          ))}
                        </select>
                      </label>
                      <p className="hint">
                        원문의 분류를 확인해 지정하세요. 분류를 변경하면 승인이
                        해제되며 다시 전체 확인 완료해야 합니다.
                      </p>
                      {categoryError && (
                        <ErrorNotice
                          error={categoryError}
                          context="review"
                          onRefresh={() => {
                            setCategoryOpen(false);
                            void refreshCurrent();
                          }}
                        />
                      )}
                      <div className="dialog-actions">
                        <button
                          disabled={busy}
                          onClick={() => setCategoryOpen(false)}
                        >
                          취소
                        </button>
                        <button
                          disabled={busy}
                          onClick={() => void saveCategory()}
                        >
                          분류 저장
                        </button>
                      </div>
                    </div>
                  )}
                </section>
                <section
                  className="review-metadata-card"
                  aria-label="원문 게시일 확인"
                >
                  <h3>
                    {checks.find((check) => check.id === "source-date")
                      ?.resolved
                      ? "✓"
                      : "⚠"}{" "}
                    원문 게시일
                  </h3>
                  <p>
                    {article.publishedAt &&
                    Number.isFinite(Date.parse(article.publishedAt))
                      ? new Intl.DateTimeFormat("ko-KR", {
                          timeZone: "Asia/Seoul",
                          dateStyle: "medium",
                        }).format(new Date(article.publishedAt))
                      : "확인 필요"}
                  </p>
                  {checks
                    .filter(
                      (check) => check.id === "source-date" && !check.resolved,
                    )
                    .map((check) => (
                      <p className="error" key={check.id}>
                        {check.message}
                      </p>
                    ))}
                  {!sourceDateOpen && (
                    <button
                      disabled={
                        busy ||
                        ![
                          "COLLECTED",
                          "IN_REVIEW",
                          "NEEDS_CONFIRMATION",
                          "TRANSLATION_FAILED",
                          "APPROVED",
                          "UPLOAD_FAILED",
                        ].includes(article.status)
                      }
                      onClick={() => setSourceDateOpen(true)}
                    >
                      게시일 확인·수정
                    </button>
                  )}
                  {sourceDateOpen && (
                    <SourceDateDialog
                      inline
                      key={article.id}
                      article={article}
                      onClose={() => setSourceDateOpen(false)}
                      onSave={saveSourceDate}
                      onRefresh={refreshCurrent}
                    />
                  )}
                </section>
                <ul className="segment-issues" aria-label="번역 확인 항목">
                  {reviewRows.map(({ issue, check, id }) =>
                    issue ? (
                      <ReviewIssueCard
                        key={id}
                        issue={issue}
                        entity={draft.entities.find(
                          (entity) => entity.id === issue.entityId,
                        )}
                        done={issueDone(issue.id)}
                        blockers={blockersOf(issue.id)}
                        disabled={!editable || busy}
                        labelFor={labelFor}
                        onToggle={(done) => toggleIssue(issue.id, done)}
                        onJump={jump}
                        onEdit={openEntityEditor}
                      />
                    ) : check ? (
                      <ReviewCheckCard
                        key={id}
                        check={check}
                        disabled={!editable || busy}
                        onAction={fixCheck}
                      />
                    ) : null,
                  )}
                  <li className={progress.approved ? "is-resolved" : ""}>
                    <strong>
                      {progress.approved ? "✓ 확인 완료" : "○ 완료 대기"} · 최종
                      저장·승인
                    </strong>
                    <p>
                      {progress.approved
                        ? "전체 확인과 저장·승인이 완료되어 게시할 수 있습니다."
                        : "전체 확인 완료를 누르면 확인 항목을 모두 체크하고 현재 번역을 저장·승인합니다. 수정 필요 항목은 먼저 해결해 주세요."}
                    </p>
                  </li>
                </ul>
                {!issues.length && (
                  <p className="empty-state">
                    번역 확인 항목이 없습니다. 원문과 번역을 대조해 주세요.
                  </p>
                )}
              </div>
            </aside>
          </div>
          <footer className="workspace-footer">
            <div className="footer-left">
              <button disabled={busy} onClick={() => setDialog("preview")}>
                미리보기
              </button>
              {undo?.articleId === article.id && (
                <button
                  disabled={busy || !editable}
                  onClick={() => {
                    mutateDraft(() => undo.draft);
                    setNotice(`${undo.label}를 되돌렸습니다.`);
                  }}
                >
                  되돌리기
                </button>
              )}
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
                    setUndo(null);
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
                disabled={!editable || busy}
                title="확인 항목 체크·최종 검사·저장·승인을 함께 처리합니다."
                onClick={completeAllIssues}
              >
                {progress.approved ? "전체 확인 완료됨" : "전체 확인 완료"}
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
                  현재 분류 중 검증 완료 ({approved.length}건)
                </option>
              </select>
              <button
                className="publish-button"
                disabled={busy || !publishTargets.length}
                title={
                  publishTargets.length
                    ? undefined
                    : "전체 확인 완료된 기사만 게시할 수 있습니다."
                }
                onClick={publish}
              >
                게시 ({publishTargets.length}건)
              </button>
            </div>
            <div className="footer-help">
              <details className="footer-guidance">
                <summary>작업 안내</summary>
                <p role="status">{footerHint}</p>
              </details>
            </div>
          </footer>
        </>
      )}
      {editor && !entityEditor && (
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
            수정 내용은 임시저장 또는 전체 확인 완료 시 서버에 저장됩니다. 확인
            필요 항목은 우측 확인 필요 영역에서 확인 완료를 체크해 주세요.
          </p>
          {draft?.entities
            .filter((entity) =>
              entity.occurrences.some(
                (occurrence) => occurrence.key === editor.key,
              ),
            )
            .map((entity) => (
              <button
                className="editor-entity"
                key={entity.id}
                onClick={() => openEntityEditor(entity)}
              >
                {entity.source} · 명칭 수정 (
                {
                  entity.occurrences.filter(
                    (occurrence) => occurrence.role === "name",
                  ).length
                }
                곳)
              </button>
            ))}
          {editorPreview?.changed.map((entity) => (
            <p className="hint" key={entity.id}>
              {entity.source} → {entity.canonicalEn}: 연결된 명칭{" "}
              {
                entity.occurrences.filter(
                  (occurrence) => occurrence.role === "name",
                ).length
              }
              곳에 함께 적용됩니다.
            </p>
          ))}
          {editorPreview?.error && (
            <p className="error" role="alert">
              {editorPreview.error}
            </p>
          )}
          {error && (
            <ErrorNotice
              error={error}
              context="review"
              articleId={article?.id}
            />
          )}
          <div className="dialog-actions">
            <button onClick={() => setEditor(null)}>취소</button>
            <button
              className="primary-button"
              disabled={
                (editor.required && !editor.value.trim()) ||
                !!editorPreview?.error
              }
              onClick={applyEdit}
            >
              수정 적용
            </button>
          </div>
        </WorkspaceDialog>
      )}
      {entityEditor && editingEntity && (
        <WorkspaceDialog
          title={`${editingEntity.source} 명칭 수정`}
          onClose={() => setEntityEditor(null)}
        >
          <label htmlFor="entity-editor">기사 전체에 적용할 영문 표기</label>
          <input
            id="entity-editor"
            autoFocus
            maxLength={1000}
            value={entityEditor.value}
            onChange={(event) =>
              setEntityEditor({ ...entityEditor, value: event.target.value })
            }
          />
          <p className="hint">
            동일 대상으로 연결된 명칭{" "}
            {
              editingEntity.occurrences.filter(
                (occurrence) => occurrence.role === "name",
              ).length
            }
            곳에 적용합니다. 약칭과 주변 직함·소유격은 유지합니다.
          </p>
          <ul className="entity-location-list">
            {[
              ...new Set(
                editingEntity.occurrences.map((occurrence) => occurrence.key),
              ),
            ].map((key) => (
              <li key={key}>
                {labelFor(key)}:{" "}
                {[
                  ...new Set(
                    editingEntity.occurrences
                      .filter((occurrence) => occurrence.key === key)
                      .map((occurrence) => occurrence.text),
                  ),
                ].join(" / ")}
              </li>
            ))}
          </ul>
          {error && (
            <ErrorNotice
              error={error}
              context="review"
              articleId={article?.id}
            />
          )}
          <div className="dialog-actions">
            <button onClick={() => setEntityEditor(null)}>취소</button>
            <button
              className="primary-button"
              disabled={!entityEditor.value.trim() || busy}
              onClick={applyEntityEdit}
            >
              전체 위치에 적용
            </button>
          </div>
        </WorkspaceDialog>
      )}
      {dialog === "names" && !entityEditor && draft && (
        <WorkspaceDialog title="기사의 명칭" onClose={() => setDialog(null)}>
          <p className="hint">
            명칭을 수정하면 같은 대상으로 연결된 제목·본문·캡션의 표기가 함께
            바뀝니다.
          </p>
          <ul className="entity-list">
            {draft.entities.map((entity) => (
              <li key={entity.id}>
                <strong>{entity.source}</strong>
                <p>
                  {[
                    ...new Set(
                      entity.occurrences.map((occurrence) => occurrence.text),
                    ),
                  ].join(" / ") || entity.canonicalEn}
                </p>
                <span className="hint">
                  {entity.occurrences.length}곳 ·{" "}
                  {entity.confirmed ? "확정 표기 있음" : "표기 확인 필요"}
                </span>{" "}
                <button
                  disabled={!editable || busy}
                  onClick={() => openEntityEditor(entity)}
                >
                  명칭 수정
                </button>
              </li>
            ))}
          </ul>
        </WorkspaceDialog>
      )}
      {dialog === "guidelines" && (
        <WorkspaceDialog title="확인 필요 지침" onClose={() => setDialog(null)}>
          <ul className="review-guidelines">
            <li>
              같은 기관·인물·명칭은 기사 전체에서 한 번만 표시하고 등장 위치를
              연결합니다. 동명이인은 구분합니다.
            </li>
            <li>
              공식 영문명을 용어집이나 원문에서 확인할 수 없을 때 명칭 표기를
              검토합니다.
            </li>
            <li>
              같은 대상의 영문 표기가 다르면 하나의 항목에서 통일합니다. 의도된
              약칭은 보존합니다.
            </li>
            <li>
              숫자·날짜·단위의 대응, 핵심 정보의 누락·추가, 주체·부정·수상
              등급의 변화와 원문 모호성을 구체적인 근거와 함께 검토합니다.
            </li>
            <li>
              일반 단어, 단순 문체 선호, 근거가 있는 표기는 확인 필요에서
              제외합니다.
            </li>
            <li>
              관련 문구를 수정하면 해당 확인 상태가 해제됩니다. 재번역에서는
              확정한 명칭을 재사용하고 표기 충돌이 생기면 같은 항목을 다시
              검토합니다.
            </li>
            <li>
              전체 확인 완료는 현재 기사의 확인 항목 체크·최종 검사·저장·승인을
              함께 처리합니다. 빈 번역·명칭 불일치·분류·게시일·이미지 오류는
              목록에서 먼저 해결해야 합니다. 완료 후 현재 기사 게시 버튼이
              활성화되며, 공개는 게시 버튼으로 진행합니다.
            </li>
          </ul>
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
            번역을 교체합니다. 확정한 명칭을 재사용하고, 같은 명칭의 확인 항목은
            유지하며 변경된 부분을 다시 검토합니다.
          </p>
          {error && (
            <ErrorNotice
              error={error}
              context="translation"
              articleId={article?.id}
              onRefresh={refreshCurrent}
            />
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
      {conflict && article && working && (
        <WorkspaceDialog
          title="최신 기사와 수정 초안 비교"
          wide
          onClose={() => setConflict(null)}
        >
          <p>
            현재 초안과 서버의 최신 내용이 다릅니다. 초안을 보관한 뒤 최신
            버전으로 전환할 수 있습니다.
          </p>
          <div className="conflict-columns">
            <label>
              현재 수정 초안
              <textarea
                readOnly
                rows={12}
                value={reviewItems(working)
                  .map((item) => `${item.label}\n${item.en}`)
                  .join("\n\n")}
              />
            </label>
            <label>
              서버의 최신 내용
              <textarea
                readOnly
                rows={12}
                value={reviewItems(conflict)
                  .map((item) => `${item.label}\n${item.en}`)
                  .join("\n\n")}
              />
            </label>
          </div>
          <div className="dialog-actions">
            <button onClick={() => setConflict(null)}>초안으로 돌아가기</button>
            <button
              onClick={() => {
                const value = {
                  articleId: article.id,
                  text: reviewItems(working)
                    .map((item) => `${item.label}\n${item.en}`)
                    .join("\n\n"),
                };
                setBackup(value);
                try {
                  localStorage.setItem(
                    "sogang.review-backup.v1",
                    JSON.stringify(value),
                  );
                } catch {
                  setNotice(
                    "초안은 이 화면에서 보관됩니다. 브라우저를 닫기 전에 복사하세요.",
                  );
                }
                acceptSaved(conflict);
                setConflict(null);
                setError("");
              }}
            >
              초안을 보관하고 최신 버전 열기
            </button>
          </div>
        </WorkspaceDialog>
      )}
      {backupOpen && backup && (
        <WorkspaceDialog
          title="보관한 수정 초안"
          onClose={() => setBackupOpen(false)}
        >
          <p>
            충돌 당시 초안입니다. 필요한 문구를 복사해 최신 기사에 반영하세요.
          </p>
          <textarea readOnly rows={16} value={backup.text} />
        </WorkspaceDialog>
      )}
    </main>
  );
}
