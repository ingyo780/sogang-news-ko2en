import { useEffect, useRef, useState } from "react";
import {
  controlCollectionBatch,
  createCollectionBatch,
  getCollectionBatch,
  completeCollectionResults,
} from "../api/articles";
import type { BatchInput } from "../api/articles";
import type { CollectedArticle, CollectionBatch } from "../types";
import { asApiError } from "../utils/apiError";
import type { ApiError } from "../utils/apiError";
import ErrorNotice from "./ErrorNotice";
import TextOnlyCollectionDialog from "./TextOnlyCollectionDialog";

// 이번 세션에만 유지 (새로고침하면 이어서 표시, 재시작하면 빈 상태로 시작)
const storageKey = "sogang.session.collection-batch.v1";
type SavedInput = BatchInput & { delivered?: boolean };
function loadInput(): SavedInput | null {
  try {
    const value = JSON.parse(sessionStorage.getItem(storageKey) ?? "null");
    return typeof value?.requestId === "string" &&
      /^[0-9a-f-]{36}$/i.test(value.requestId) &&
      /^\d{4}-\d{2}-\d{2}$/.test(value.startDate) &&
      /^\d{4}-\d{2}-\d{2}$/.test(value.endDate)
      ? value
      : null;
  } catch {
    return null;
  }
}
function remember(input: SavedInput) {
  try {
    sessionStorage.setItem(storageKey, JSON.stringify(input));
  } catch {
    /* Operation continues without browser storage. */
  }
}

export default function PeriodCollectionPanel({
  onCollected,
  onRunningChange,
  onSubmit,
  onProblem,
}: {
  // 수집이 끝나면 작업 목록을 이 기간의 기사로 교체한다.
  onCollected: (values: CollectedArticle[]) => void;
  onRunningChange?: (running: boolean) => void;
  // 수집 버튼을 눌렀을 때 (기사 수집 묶음을 접는다)
  onSubmit?: () => void;
  // 오류·수집 실패가 생겼을 때 (접힌 묶음을 다시 펼쳐 안내를 보여준다)
  onProblem?: () => void;
}) {
  const [input, setInput] = useState(loadInput);
  const [startDate, setStartDate] = useState(input?.startDate ?? "");
  const [endDate, setEndDate] = useState(input?.endDate ?? "");
  const [job, setJob] = useState<CollectionBatch | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [retryDialog, setRetryDialog] = useState(false);
  const [tick, setTick] = useState(0);
  const submitted = useRef(false);
  const pendingSubmission = useRef<SavedInput | null>(null);
  const delivered = useRef(input?.delivered ? input.requestId : "");
  const running =
    submitting ||
    (!!input &&
      !error &&
      (!job || ["DISCOVERING", "READY", "COLLECTING"].includes(job.state)));
  useEffect(() => {
    onRunningChange?.(running);
  }, [running, onRunningChange]);

  useEffect(() => {
    if (!input) return;
    let active = true;
    let timer: number | undefined;
    async function poll() {
      try {
        let value = await getCollectionBatch(input!.requestId);
        if (!active) return;
        if (value.state === "READY")
          value = await controlCollectionBatch(value.id, "start");
        if (!active) return;
        setJob(value);
        setError(null);
        if (["DISCOVERING", "READY", "COLLECTING"].includes(value.state)) {
          timer = window.setTimeout(poll, 1500);
          return;
        }
        value = await completeCollectionResults(value);
        if (!active) return;
        setJob(value);
        if (delivered.current !== value.id) {
          const articles = value.items.flatMap((item) =>
            item.article && ["EXTRACTED", "DATABASE"].includes(item.state)
              ? [
                  {
                    ...item.article,
                    collectionOrigin:
                      item.state === "EXTRACTED"
                        ? ("extracted" as const)
                        : ("database" as const),
                  },
                ]
              : [],
          );
          onCollected(articles);
          delivered.current = value.id;
          remember({ ...input!, delivered: true });
        }
      } catch (cause) {
        if (!active) return;
        setError(asApiError(cause));
        timer = window.setTimeout(poll, 5000);
      }
    }
    void poll();
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [input, onCollected, tick]);

  async function collect() {
    if (submitted.current) return;
    submitted.current = true;
    onSubmit?.();
    setSubmitting(true);
    setError(null);
    const next: SavedInput =
      pendingSubmission.current?.startDate === startDate &&
      pendingSubmission.current.endDate === endDate
        ? pendingSubmission.current
        : {
            requestId: crypto.randomUUID(),
            startDate,
            endDate,
            autoCollect: true,
          };
    pendingSubmission.current = next;
    remember(next);
    try {
      const value = await createCollectionBatch(next);
      remember(next);
      delivered.current = "";
      setJob(value);
      setInput(next);
      pendingSubmission.current = null;
    } catch (cause) {
      setError(asApiError(cause));
    } finally {
      submitted.current = false;
      setSubmitting(false);
    }
  }

  async function retry(textOnly = false) {
    if (!job || !input || submitted.current) return;
    submitted.current = true;
    setRetryDialog(false);
    setSubmitting(true);
    setError(null);
    try {
      const value = await controlCollectionBatch(job.id, "retry", { textOnly });
      const next = { ...input, delivered: false };
      delivered.current = "";
      remember(next);
      setJob(value);
      setInput(next);
    } catch (cause) {
      setError(asApiError(cause));
    } finally {
      submitted.current = false;
      setSubmitting(false);
    }
  }
  const success = (job?.counts.EXTRACTED ?? 0) + (job?.counts.DATABASE ?? 0);
  const failed = job?.counts.FAILED ?? 0;
  const problem = !!error || !!job?.error || failed > 0;
  useEffect(() => {
    if (problem) onProblem?.();
  }, [problem, onProblem]);
  return (
    <div className="period-panel">
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void collect();
        }}
      >
        <div className="date-inputs">
          <label>
            시작일
            <input
              type="date"
              required
              value={startDate}
              max={endDate || undefined}
              disabled={running}
              onChange={(event) => setStartDate(event.target.value)}
            />
          </label>
          <label>
            종료일
            <input
              type="date"
              required
              value={endDate}
              min={startDate || undefined}
              disabled={running}
              onChange={(event) => setEndDate(event.target.value)}
            />
          </label>
          <button
            type="submit"
            className="collect-button"
            disabled={running || !startDate || !endDate || startDate > endDate}
          >
            {running ? "기사 수집 중…" : "기사 수집"}
          </button>
        </div>
        <p className="hint">
          원문 게시일 기준 · 한국시간 · 시작일과 종료일 포함 · 모든 기사 분류
        </p>
      </form>
      {job && (
        <div className="collection-progress" role="status" aria-live="polite">
          <p>
            {job.state === "DISCOVERING"
              ? `기간 내 기사를 찾고 있습니다. (${job.scannedPages}페이지 확인)`
              : running
                ? `${job.total}건 중 ${success}건 수집 완료${failed ? ` · 실패 ${failed}건` : ""}`
                : `작업 목록을 이 기간의 기사 ${success}건으로 바꿨습니다.${failed ? ` 수집 실패 ${failed}건` : ""}`}
          </p>
        </div>
      )}
      {error && (
        <ErrorNotice
          error={error}
          context="collection"
          onRefresh={() => setTick((value) => value + 1)}
        />
      )}
      {job?.error && (
        <ErrorNotice
          error={job.error.message ?? "수집 작업을 완료하지 못했습니다."}
          context="collection"
        />
      )}
      {!!failed && (
        <details>
          <summary>수집하지 못한 기사 {failed}건</summary>
          <ul>
            {job?.items
              .filter((item) => item.state === "FAILED")
              .map((item) => (
                <li key={item.sourceId}>
                  <a href={item.sourceUrl} target="_blank" rel="noreferrer">
                    {item.titleKo}
                  </a>{" "}
                  — {item.errorMessage}
                </li>
              ))}
          </ul>
        </details>
      )}
      {job && ["FAILED", "PARTIAL", "CANCELLED"].includes(job.state) && (
        <button
          type="button"
          disabled={submitting}
          onClick={() => {
            if (job.items.some((item) => item.canCollectTextOnly))
              setRetryDialog(true);
            else void retry();
          }}
        >
          미완료 기사 다시 수집
        </button>
      )}
      {retryDialog && (
        <TextOnlyCollectionDialog
          onClose={() => setRetryDialog(false)}
          onConfirm={() => void retry(true)}
          onRetry={() => void retry()}
        />
      )}
    </div>
  );
}
