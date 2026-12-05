import { useEffect, useRef, useState } from "react";
import {
  cancelAutomaticPublication,
  createAutomaticPublication,
  getAutomaticPublication,
  getAutomaticPublications,
  resumeAutomaticPublication,
  translationSnapshot,
} from "../api/articles";
import type {
  TranslationConfiguration,
  TranslationSnapshot,
} from "../api/articles";
import type { AutomaticPublicationBatch } from "../types";
import { asApiError } from "../utils/apiError";
import type { ApiError } from "../utils/apiError";
import ErrorNotice from "./ErrorNotice";

const storageKey = "sogang.automatic-publication.v1";
type Request = {
  requestId: string;
  articleIds: string[];
} & TranslationSnapshot;
function loadRequest(): Request | null {
  try {
    const value = JSON.parse(localStorage.getItem(storageKey) ?? "null");
    const isId = (id: unknown) =>
      typeof id === "string" &&
      /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(id);
    return isId(value?.requestId) &&
      Array.isArray(value.articleIds) &&
      value.articleIds.length > 0 &&
      value.articleIds.every(isId)
      ? value
      : null;
  } catch {
    return null;
  }
}
const labels = {
  QUEUED: "대기",
  RUNNING: "번역·게시 준비 중",
  PUBLISHING: "게시 중",
  PUBLISHED: "게시 완료",
  FAILED: "실패",
  UNKNOWN: "게시 결과 확인 필요",
  WAITING_CREDENTIALS: "API 재연결 대기",
};

function clearStoredRequest(requestId: string) {
  try {
    if (loadRequest()?.requestId === requestId)
      localStorage.removeItem(storageKey);
  } catch {
    /* 저장소를 쓸 수 없으면 지울 것도 없다. */
  }
}

export default function AutomaticPublicationPanel({
  articleIds,
  disabled,
  notice,
  onComplete,
  configuration,
}: {
  articleIds: string[];
  disabled: boolean;
  // 버튼이 꺼진 이유 등 버튼 바로 아래에 보여줄 안내
  notice?: string;
  onComplete: () => void;
  configuration: TranslationConfiguration | null;
}) {
  const [request, setRequest] = useState(loadRequest);
  // 서버에서 진행 중인 자동 게시 작업을 확인했는지
  const [ready, setReady] = useState(false);
  const [historyRetry, setHistoryRetry] = useState(0);
  const [historyError, setHistoryError] = useState<ApiError | null>(null);
  // 진행 상황을 보여줄 작업: 이 화면에서 시작했거나 아직 진행 중인 작업만 (지난 결과는 숨김)
  const live = useRef<string | null>(null);
  const [job, setJob] = useState<AutomaticPublicationBatch | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [tick, setTick] = useState(0);
  const notified = useRef("");
  const submitting = useRef(false);
  const running =
    !!request && !job?.completed && !job?.waitingForCredentials && !error;
  const pending = !!request && !job?.completed;

  useEffect(() => {
    let active = true;
    void getAutomaticPublications()
      .then((batches) => {
        if (!active) return;
        setReady(true);
        setHistoryError(null);
        // 이 브라우저에서 보낸 요청이 아직 끝나지 않았으면(또는 서버에 아직 없으면) 이어서 처리하고,
        // 이미 끝난 작업은 보여주지 않는다. 그 밖에는 진행 중인 작업만 이어서 보여준다.
        const local = loadRequest();
        const known = local
          ? batches.find((batch) => batch.id === local.requestId)
          : undefined;
        if (local && !known?.completed) {
          setRequest(local);
          return;
        }
        if (local) clearStoredRequest(local.requestId);
        const unfinished = batches.find((batch) => !batch.completed);
        setRequest(
          unfinished
            ? { requestId: unfinished.id, articleIds: unfinished.articleIds }
            : null,
        );
      })
      .catch((cause) => {
        if (active) setHistoryError(asApiError(cause));
      });
    return () => {
      active = false;
    };
  }, [historyRetry]);

  useEffect(() => {
    if (!request || !ready) return;
    let active = true;
    let timer: number | undefined;
    let registered = false;
    async function poll() {
      try {
        let value: AutomaticPublicationBatch;
        if (registered)
          value = await getAutomaticPublication(request!.requestId);
        else {
          try {
            value = await getAutomaticPublication(request!.requestId);
          } catch (cause) {
            if (asApiError(cause).status !== 404) throw cause;
            value = await createAutomaticPublication(request!);
          }
        }
        registered = true;
        if (!active) return;
        if (!value.completed) live.current = value.id;
        else if (live.current !== value.id) {
          // 화면을 열기 전에 이미 끝난 작업: 결과를 보여주지 않는다.
          clearStoredRequest(value.id);
          setRequest(null);
          setJob(null);
          submitting.current = false;
          return;
        }
        setJob(value);
        setError(null);
        submitting.current = false;
        if (!value.completed) timer = window.setTimeout(poll, 1500);
        else if (notified.current !== value.id) {
          notified.current = value.id;
          onComplete();
        }
      } catch (cause) {
        if (active) {
          setError(asApiError(cause));
          submitting.current = false;
        }
      }
    }
    void poll();
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [request, tick, onComplete, ready]);

  function start() {
    if (!articleIds.length || submitting.current || running) return;
    submitting.current = true;
    const value = {
      requestId: crypto.randomUUID(),
      articleIds,
      ...translationSnapshot(configuration),
    };
    try {
      localStorage.setItem(storageKey, JSON.stringify(value));
    } catch {
      /* Server retains accepted jobs. */
    }
    setError(null);
    setJob(null);
    live.current = value.requestId;
    setRequest(value);
  }
  function cancelRemaining() {
    if (!request || !job) return;
    const remaining = job.items.filter((item) =>
      ["QUEUED", "WAITING_CREDENTIALS"].includes(item.state),
    ).length;
    if (
      !window.confirm(
        `아직 시작하지 않은 ${remaining}건의 자동 게시를 취소할까요? 처리 중인 기사는 그대로 완료됩니다.`,
      )
    )
      return;
    setError(null);
    void cancelAutomaticPublication(request.requestId)
      .then((value) => {
        setJob(value);
        setTick((current) => current + 1);
      })
      .catch((cause) => setError(asApiError(cause)));
  }
  const isCancelled = (item: AutomaticPublicationBatch["items"][number]) =>
    item.error?.code === "AUTOMATIC_PUBLICATION_CANCELLED";
  const published =
    job?.items.filter((item) => item.state === "PUBLISHED").length ?? 0;
  const failed =
    job?.items.filter(
      (item) =>
        ["FAILED", "UNKNOWN"].includes(item.state) && !isCancelled(item),
    ).length ?? 0;
  const cancelled = job?.items.filter(isCancelled).length ?? 0;
  return (
    <div className="automatic-publication">
      {historyError && (
        <ErrorNotice
          error={historyError}
          context="publication"
          onRetry={() => setHistoryRetry((value) => value + 1)}
        />
      )}
      {!ready && !historyError && (
        <p role="status">자동 게시 기록을 불러오고 있습니다.</p>
      )}
      <button
        className="automatic-publish-button"
        disabled={!ready || running || (!pending && disabled)}
        onClick={
          job?.waitingForCredentials
            ? () => {
                if (request) {
                  setError(null);
                  void resumeAutomaticPublication(request.requestId)
                    .then((value) => {
                      setJob(value);
                      setTick((current) => current + 1);
                    })
                    .catch((cause) => setError(asApiError(cause)));
                }
              }
            : pending
              ? () => {
                  setError(null);
                  setTick((value) => value + 1);
                }
              : start
        }
      >
        {job?.waitingForCredentials
          ? "현재 API 설정으로 남은 작업 재개"
          : running
            ? "번역 및 즉시 게시 진행 중…"
            : pending
              ? "자동 게시 진행 상태 다시 조회"
              : "선택 기사 번역 및 즉시 게시 (승인 미실시)"}
      </button>
      {notice && !pending && <p className="error blocked-reason">{notice}</p>}
      {job?.translationModel && (
        <p className="hint">
          작업 모델: {job.translationProvider} · {job.translationModel}
        </p>
      )}
      {job?.waitingForCredentials && (
        <>
          <p role="status">
            API 연결을 확인해 주세요. 화면 상단에서 키와 모델을 적용한 뒤 남은
            작업을 재개할 수 있습니다. 완료된 기사는 다시 처리하지 않고, 관리자
            계정에 연결된 키로 번역합니다.
          </p>
          <button type="button" onClick={cancelRemaining}>
            남은 작업 취소
          </button>
        </>
      )}
      {job && (
        <div role="status" aria-live="polite">
          {job.items.length}건 중 게시 완료 {published}건
          {failed ? ` · 실패·확인 필요 ${failed}건` : ""}
          {cancelled ? ` · 취소 ${cancelled}건` : ""}
          {job.completed ? " · 작업 종료" : ""}
        </div>
      )}
      {error && (
        <ErrorNotice
          error={error}
          context="publication"
          onRetry={() => {
            setError(null);
            setTick((value) => value + 1);
          }}
          onRefresh={() => {
            setError(null);
            setTick((value) => value + 1);
          }}
          onCheckPublication={() => {
            setError(null);
            setTick((value) => value + 1);
          }}
        />
      )}
      {job && (
        <ul className="automatic-publication-results">
          {job.items.map((item) => (
            <li key={item.articleId}>
              <strong>{item.title}</strong>
              <span>{isCancelled(item) ? "취소됨" : labels[item.state]}</span>
              {item.error && <p className="error">{item.error.message}</p>}
              {item.publishedUrl && (
                <a href={item.publishedUrl} target="_blank" rel="noreferrer">
                  게시된 기사 보기
                </a>
              )}
              {["FAILED", "UNKNOWN"].includes(item.state) && (
                <a href={`/translate?ids=${item.articleId}`}>기사 확인</a>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
