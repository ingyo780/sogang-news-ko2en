import { useEffect, useRef, useState } from "react";
import {
  controlCollectionBatch,
  createCollectionBatch,
  getCollectionBatch,
  getCollectionBatches,
} from "../api/articles";
import type { BatchInput } from "../api/articles";
import type {
  CollectedArticle,
  CollectionBatch,
  CollectionBatchSummary,
} from "../types";
import { categoryLabels, knownCategories } from "../utils/articleCategory";
import { formatDate, statusLabel } from "../utils/articleStatus";
import { asApiError, ApiError } from "../utils/apiError";
import ErrorNotice from "./ErrorNotice";

const key = "sogang.collection-batch.v1";
function loadInput(): BatchInput | null {
  try {
    const value = JSON.parse(localStorage.getItem(key) ?? "null");
    return value &&
      typeof value.requestId === "string" &&
      /^[0-9a-f-]{36}$/i.test(value.requestId) &&
      typeof value.startDate === "string" &&
      typeof value.endDate === "string" &&
      Array.isArray(value.categories) &&
      value.categories.every((category: unknown) =>
        knownCategories.includes(category as never),
      )
      ? value
      : null;
  } catch {
    return null;
  }
}
const stateLabels = {
  DISCOVERING: "대상 목록 확인 중",
  READY: "추출 대상 확인",
  COLLECTING: "기사 추출 중",
  COMPLETED: "수집 완료",
  PARTIAL: "일부 실패·확인 필요",
  FAILED: "작업 오류",
  CANCELLED: "중단됨",
};
const itemLabels = {
  PENDING: "추출 대기",
  RUNNING: "추출 중",
  EXTRACTED: "새로 추출함",
  DATABASE: "DB에서 불러옴",
  FAILED: "오류·확인 필요",
  SKIPPED: "선택에서 제외",
};
export default function PeriodCollectionPanel({
  existingIds,
  onAdd,
}: {
  existingIds: string[];
  onAdd: (values: CollectedArticle[]) => void;
}) {
  const [savedInput, setSavedInput] = useState(loadInput);
  const [startDate, setStartDate] = useState(savedInput?.startDate ?? "");
  const [endDate, setEndDate] = useState(savedInput?.endDate ?? "");
  const [categories, setCategories] = useState(
    savedInput?.categories ?? [...knownCategories],
  );
  const [id, setId] = useState(savedInput?.requestId ?? "");
  const [job, setJob] = useState<CollectionBatch | null>(null);
  const [recent, setRecent] = useState<CollectionBatchSummary[]>([]);
  const [pages, setPages] = useState<string[]>([""]);
  const [selected, setSelected] = useState<string[]>([]);
  const [resultSelected, setResultSelected] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [readError, setReadError] = useState<ApiError | null>(null);
  const [actionError, setActionError] = useState<ApiError | null>(null);
  const [tick, setTick] = useState(0);
  const inFlight = useRef(false);
  const after = pages.at(-1) || undefined;
  const running = job?.state === "DISCOVERING" || job?.state === "COLLECTING";
  useEffect(() => {
    let active = true;
    void getCollectionBatches()
      .then((rows) => {
        if (active) setRecent(rows);
      })
      .catch((error) => {
        if (active) setReadError(asApiError(error));
      });
    return () => {
      active = false;
    };
  }, [tick]);
  useEffect(() => {
    if (!id) return;
    let active = true;
    let timer: number | undefined;
    async function poll() {
      try {
        const value = await getCollectionBatch(id, after);
        if (!active) return;
        setJob(value);
        setReadError(null);
        if (value.state === "DISCOVERING" || value.state === "COLLECTING")
          timer = window.setTimeout(poll, 1500);
      } catch (error) {
        if (active) {
          setReadError(asApiError(error));
          timer = window.setTimeout(poll, 5000);
        }
      }
    }
    void poll();
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [id, after, tick]);
  async function action(callback: () => Promise<CollectionBatch>) {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setActionError(null);
    try {
      const value = await callback();
      setId(value.id);
      setJob(value);
      setTick((old) => old + 1);
    } catch (error) {
      setActionError(asApiError(error));
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }
  function remember(input: BatchInput) {
    setSavedInput(input);
    try {
      localStorage.setItem(key, JSON.stringify(input));
    } catch {
      /* DB retains the job; recent jobs remain available. */
    }
  }
  const results =
    job?.items.filter(
      (item) => item.article && ["EXTRACTED", "DATABASE"].includes(item.state),
    ) ?? [];
  const addable = results.filter(
    (item) => !existingIds.includes(item.article!.id),
  );
  const chosen = addable.filter((item) =>
    resultSelected.includes(item.sourceId),
  );
  return (
    <div className="period-panel">
      <form
        onSubmit={(event) => {
          event.preventDefault();
          const same =
            savedInput &&
            savedInput.startDate === startDate &&
            savedInput.endDate === endDate &&
            [...savedInput.categories].sort().join() ===
              [...categories].sort().join();
          const input: BatchInput = same
            ? savedInput
            : {
                requestId: crypto.randomUUID(),
                startDate,
                endDate,
                categories,
              };
          remember(input);
          setId(input.requestId);
          setPages([""]);
          setSelected([]);
          setResultSelected([]);
          void action(() => createCollectionBatch(input));
        }}
      >
        <div className="date-inputs">
          <label>
            시작일
            <input
              type="date"
              value={startDate}
              max={endDate || undefined}
              required
              disabled={busy || running}
              onChange={(event) => setStartDate(event.target.value)}
            />
          </label>
          <label>
            종료일
            <input
              type="date"
              value={endDate}
              min={startDate || undefined}
              required
              disabled={busy || running}
              onChange={(event) => setEndDate(event.target.value)}
            />
          </label>
        </div>
        <fieldset disabled={busy || running}>
          <legend>수집할 기사 분류</legend>
          <label>
            <input
              type="checkbox"
              checked={categories.length === 3}
              onChange={(event) =>
                setCategories(event.target.checked ? [...knownCategories] : [])
              }
            />
            전체
          </label>
          {knownCategories.map((category) => (
            <label key={category}>
              <input
                type="checkbox"
                checked={categories.includes(category)}
                onChange={(event) =>
                  setCategories((old) =>
                    event.target.checked
                      ? [...old, category]
                      : old.filter((item) => item !== category),
                  )
                }
              />
              {categoryLabels[category]}
            </label>
          ))}
        </fieldset>
        <p className="hint">
          원문 게시일 기준 · 한국시간 · 시작일과 종료일 모두 포함
        </p>
        <button
          type="submit"
          disabled={
            busy ||
            running ||
            !categories.length ||
            !startDate ||
            !endDate ||
            startDate > endDate
          }
        >
          기간 내 대상 조회
        </button>
        {job && !running && (
          <button
            type="button"
            disabled={busy}
            onClick={() => {
              setId("");
              setJob(null);
              setSavedInput(null);
              setPages([""]);
              try {
                localStorage.removeItem(key);
              } catch {
                /* optional browser persistence */
              }
            }}
          >
            새 기간 조회
          </button>
        )}
      </form>
      {!!recent.length && (
        <label>
          최근 기간 수집 작업
          <select
            value={id}
            disabled={busy}
            onChange={(event) => {
              setId(event.target.value);
              setJob(null);
              setPages([""]);
              setSelected([]);
              setResultSelected([]);
              const value = recent.find(
                (item) => item.id === event.target.value,
              );
              if (value) {
                const input = {
                  requestId: value.id,
                  startDate: value.startDate,
                  endDate: value.endDate,
                  categories: value.categories,
                };
                remember(input);
                setStartDate(input.startDate);
                setEndDate(input.endDate);
                setCategories(input.categories);
              }
              setTick((old) => old + 1);
            }}
          >
            <option value="">작업 선택</option>
            {recent.map((item) => (
              <option value={item.id} key={item.id}>
                {item.startDate} ~ {item.endDate} · {stateLabels[item.state]} ·{" "}
                {formatDate(item.createdAt)}
              </option>
            ))}
          </select>
        </label>
      )}
      {(actionError || readError) && (
        <ErrorNotice
          error={actionError ?? readError}
          context="history"
          onRefresh={() => setTick((old) => old + 1)}
          onRetry={() => setTick((old) => old + 1)}
        />
      )}
      {job && (
        <section aria-label="기간 수집 진행">
          <div className="panel-heading">
            <strong>{stateLabels[job.state]}</strong>
            <button disabled={busy} onClick={() => setTick((old) => old + 1)}>
              상태 새로고침
            </button>
          </div>
          <p className="hint">
            {job.startDate} ~ {job.endDate} ·{" "}
            {job.categories
              .map((category) => categoryLabels[category])
              .join(" / ")}
            <br />
            목록 {job.scannedPages}페이지 확인 · 대상 {job.total}건 · 신규{" "}
            {job.counts.EXTRACTED ?? 0}건 · DB 재사용 {job.counts.DATABASE ?? 0}
            건 · 실패 {job.counts.FAILED ?? 0}건 · 제외{" "}
            {job.counts.SKIPPED ?? 0}건
          </p>
          {running && (
            <p role="status">
              {job.cancelRequested
                ? "현재 처리 중인 기사를 마친 뒤 중단합니다."
                : "다른 화면으로 이동해도 작업은 계속됩니다."}
            </p>
          )}
          {job.error && (
            <ErrorNotice
              error={job.error}
              context="history"
              onRefresh={() => setTick((old) => old + 1)}
            />
          )}
          <div className="list-actions">
            {job.state === "READY" && (
              <>
                <button
                  disabled={busy || !(job.counts.PENDING ?? 0)}
                  onClick={() =>
                    void action(() => controlCollectionBatch(id, "start"))
                  }
                >
                  전체 대상 추출 ({job.counts.PENDING ?? 0}건)
                </button>
                <button
                  disabled={busy || !selected.length}
                  onClick={() =>
                    void action(() =>
                      controlCollectionBatch(id, "start", selected),
                    )
                  }
                >
                  선택 대상 추출 ({selected.length}건)
                </button>
              </>
            )}
            {["DISCOVERING", "READY", "COLLECTING"].includes(job.state) && (
              <button
                disabled={busy || job.cancelRequested}
                onClick={() =>
                  void action(() => controlCollectionBatch(id, "cancel"))
                }
              >
                중단
              </button>
            )}
            {["FAILED", "PARTIAL", "CANCELLED"].includes(job.state) && (
              <button
                disabled={busy}
                onClick={() =>
                  void action(() => controlCollectionBatch(id, "retry"))
                }
              >
                {job.discoveryComplete
                  ? "실패·남은 추출 재개"
                  : "목록 조회 이어서 재시도"}
              </button>
            )}
          </div>
          {!job.total && job.state === "READY" && (
            <p>이 기간에 해당하는 기사가 없습니다.</p>
          )}
          <ul className="batch-items">
            {job.items.map((item) => (
              <li key={item.sourceId}>
                <div>
                  <label>
                    {job.state === "READY" && item.state === "PENDING" && (
                      <input
                        type="checkbox"
                        aria-label={`${item.titleKo} 추출 선택`}
                        checked={selected.includes(item.sourceId)}
                        onChange={(event) =>
                          setSelected((old) =>
                            event.target.checked
                              ? [...old, item.sourceId]
                              : old.filter((value) => value !== item.sourceId),
                          )
                        }
                      />
                    )}
                    <strong>{item.titleKo}</strong>
                  </label>
                  <p className="hint">
                    {categoryLabels[item.category]} ·{" "}
                    {formatDate(item.publishedAt)} · {itemLabels[item.state]}
                    {item.article
                      ? ` · 저장 기사: ${statusLabel[item.article.status]}`
                      : ""}
                  </p>
                  {item.errorCode && (
                    <ErrorNotice
                      error={{
                        code: item.errorCode,
                        message: item.errorMessage ?? "원문을 확인하세요.",
                      }}
                      context="history"
                      articleId={item.articleId ?? undefined}
                    />
                  )}
                </div>
                <a href={item.sourceUrl} target="_blank" rel="noreferrer">
                  원문
                </a>
              </li>
            ))}
          </ul>
          <div className="list-actions">
            <button
              disabled={pages.length === 1 || busy}
              onClick={() => setPages((old) => old.slice(0, -1))}
            >
              이전 페이지
            </button>
            <span>{pages.length}페이지</span>
            <button
              disabled={!job.nextCursor || busy}
              onClick={() => setPages((old) => [...old, job.nextCursor!])}
            >
              다음 페이지
            </button>
          </div>
          {!!results.length && (
            <div className="batch-results">
              <p>
                완료된 기사 중 작업 목록에 추가할 기사를 선택하세요. 전체 결과는
                수집 이력에도 보관됩니다.
              </p>
              {results.map((item) => (
                <label key={item.sourceId}>
                  <input
                    type="checkbox"
                    checked={
                      existingIds.includes(item.article!.id) ||
                      resultSelected.includes(item.sourceId)
                    }
                    disabled={existingIds.includes(item.article!.id)}
                    onChange={(event) =>
                      setResultSelected((old) =>
                        event.target.checked
                          ? [...old, item.sourceId]
                          : old.filter((value) => value !== item.sourceId),
                      )
                    }
                  />
                  {item.titleKo}
                  {existingIds.includes(item.article!.id)
                    ? " · 작업 목록에 있음"
                    : ""}
                </label>
              ))}
              <button
                disabled={
                  !chosen.length || existingIds.length + chosen.length > 100
                }
                onClick={() => {
                  onAdd(
                    chosen.map((item) => ({
                      ...item.article!,
                      collectionOrigin:
                        item.state === "EXTRACTED" ? "extracted" : "database",
                    })),
                  );
                  setResultSelected([]);
                }}
              >
                선택 결과 작업 목록에 추가 ({chosen.length}건)
              </button>
              {existingIds.length + chosen.length > 100 && (
                <p className="error">
                  작업 목록은 100건까지 추가할 수 있습니다. 나머지는 수집
                  이력에서 추가하세요.
                </p>
              )}
            </div>
          )}
        </section>
      )}
    </div>
  );
}
