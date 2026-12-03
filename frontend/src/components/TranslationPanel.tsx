import { useEffect, useRef, useState } from "react";
import { Link } from "react-router";
import {
  getArticle,
  getTranslationConfiguration,
  translateArticle,
} from "../api/articles";
import type { TranslationConfiguration } from "../api/articles";
import type { Article, ArticleSummary } from "../types";

interface Props {
  targets: ArticleSummary[];
  onRemove: (url: string) => void;
  onTranslated: (article: Article) => void;
}

export default function TranslationPanel({
  targets,
  onRemove,
  onTranslated,
}: Props) {
  const [config, setConfig] = useState<TranslationConfiguration | null>(null);
  const [configError, setConfigError] = useState("");
  const [refresh, setRefresh] = useState(0);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState("");
  const [results, setResults] = useState<Record<string, string>>({});
  const running = useRef(false);
  useEffect(() => {
    let active = true;
    getTranslationConfiguration()
      .then((value) => {
        if (active) setConfig(value);
      })
      .catch((error: unknown) => {
        if (active)
          setConfigError(
            error instanceof Error
              ? error.message
              : "번역 설정을 확인하지 못했습니다.",
          );
      });
    return () => {
      active = false;
    };
  }, [refresh]);

  // Completed translations are viewed first; retranslation is an explicit action on the detail page.
  const pending = targets.filter((article) =>
    [
      "COLLECTED",
      "TRANSLATION_FAILED",
      "NEEDS_CONFIRMATION",
      "REJECTED",
    ].includes(article.status),
  );
  async function translateSelected() {
    if (running.current || !config?.configured || !pending.length) return;
    running.current = true;
    setBusy(true);
    const batch = [...pending];
    let succeeded = 0;
    try {
      for (const [index, target] of batch.entries()) {
        setProgress(
          `${index + 1}/${batch.length}건 번역 중: ${target.titleKo}`,
        );
        setResults((current) => ({ ...current, [target.id]: "번역 중…" }));
        try {
          const article = await translateArticle(target.id);
          onTranslated(article);
          succeeded++;
          setResults((current) => ({
            ...current,
            [target.id]: "번역 완료 · 검토 대기",
          }));
        } catch (error) {
          setResults((current) => ({
            ...current,
            [target.id]: `실패: ${error instanceof Error ? error.message : "번역 요청 실패"}`,
          }));
          await getArticle(target.id)
            .then(onTranslated)
            .catch(() => undefined);
        }
      }
      setProgress(
        `번역 완료: 성공 ${succeeded}건, 실패 ${batch.length - succeeded}건`,
      );
    } finally {
      running.current = false;
      setBusy(false);
    }
  }

  return (
    <section className="panel" aria-labelledby="translation-heading">
      <h2 id="translation-heading">기사 번역</h2>
      <div className="translation-settings">
        <p>
          모델: <strong>{config?.model ?? "확인 중…"}</strong>
        </p>
        <p className="hint">
          API 키는 서버의 .env에서 관리하며 브라우저에 저장하지 않습니다.
        </p>
        {config && (
          <p className="hint">
            서버 API 키:{" "}
            {config.configured
              ? "설정됨"
              : "미설정 · 설정 후 백엔드를 재시작해 주세요."}
          </p>
        )}
        {configError && (
          <p className="error" role="alert">
            {configError}
          </p>
        )}
        <button
          type="button"
          disabled={busy}
          onClick={() => {
            setConfig(null);
            setConfigError("");
            setRefresh((value) => value + 1);
          }}
        >
          연결 상태 새로고침
        </button>
      </div>
      <h3>
        번역할 기사 <span className="hint">{targets.length}건</span>
      </h3>
      <div className="target-list">
        {!targets.length && (
          <p className="empty-state">
            왼쪽에서 기사를 가져온 후 번역할 기사를 선택해 주세요.
          </p>
        )}
        <ul>
          {targets.map((target) => (
            <li key={target.id} className="target-row">
              <div>
                <strong>{target.titleKo}</strong>
                <a href={target.sourceUrl} target="_blank" rel="noreferrer">
                  {target.sourceUrl}
                </a>
                <Link to={`/articles/${target.id}`}>원문·번역 결과 보기</Link>
                <p className="hint" role="status">
                  {results[target.id] ??
                    (target.status === "IN_REVIEW"
                      ? "번역 완료 · 검토 대기"
                      : target.status === "TRANSLATING"
                        ? "번역 중"
                        : "")}
                </p>
              </div>
              <button
                type="button"
                disabled={busy}
                onClick={() => onRemove(target.sourceUrl)}
                aria-label={`${target.titleKo} 번역 대상에서 제거`}
              >
                제거
              </button>
            </li>
          ))}
        </ul>
      </div>
      <button
        type="button"
        className="translate-button"
        disabled={busy || !config?.configured || !pending.length}
        onClick={translateSelected}
      >
        {busy ? "번역 중…" : `선택 기사 번역하기 (${pending.length}건)`}
      </button>
      <p className="hint">
        이미 번역된 기사는 결과 보기에서 확인하고, 필요할 때 다시 번역할 수
        있습니다.
      </p>
      <p role="status" aria-live="polite">
        {progress}
      </p>
    </section>
  );
}
