import { useEffect, useRef, useState } from "react";
import { Link, useParams } from "react-router";
import {
  getArticle,
  getTranslationConfiguration,
  translateArticle,
} from "../api/articles";
import type { TranslationConfiguration } from "../api/articles";
import type { Article } from "../types";

export default function ArticlePage() {
  const { id } = useParams();
  const [article, setArticle] = useState<Article | null>(null);
  const [config, setConfig] = useState<TranslationConfiguration | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const translating = useRef(false);
  useEffect(() => {
    let active = true;
    if (!id) return;
    getArticle(id)
      .then((value) => {
        if (active) setArticle(value);
      })
      .catch((error: unknown) => {
        if (active)
          setError(
            error instanceof Error
              ? error.message
              : "기사를 불러오지 못했습니다.",
          );
      });
    getTranslationConfiguration()
      .then((value) => {
        if (active) setConfig(value);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [id, refresh]);

  async function handleTranslate() {
    if (!article || !config?.configured || translating.current) return;
    translating.current = true;
    setBusy(true);
    setError("");
    try {
      setArticle(await translateArticle(article.id));
    } catch (error) {
      setError(
        error instanceof Error ? error.message : "번역 요청에 실패했습니다.",
      );
      await getArticle(article.id)
        .then(setArticle)
        .catch(() => undefined);
    } finally {
      translating.current = false;
      setBusy(false);
    }
  }
  const title = article?.contentBlocks
    .flatMap((block) => (block.type === "title" ? [block.textKo] : []))
    .join("\n");
  const hasTranslation = article?.contentBlocks.some(
    (block) => block.type !== "image" && block.textEn,
  );
  const allowed =
    article &&
    [
      "COLLECTED",
      "TRANSLATION_FAILED",
      "NEEDS_CONFIRMATION",
      "IN_REVIEW",
      "REJECTED",
    ].includes(article.status);
  return (
    <main>
      <Link to="/">기사 수집 화면으로</Link>
      <h1 className="detail-title">{title ?? "원문·번역 확인"}</h1>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {!article && !error && <p role="status">기사를 불러오는 중…</p>}
      {article && (
        <>
          <p>
            <a href={article.sourceUrl} target="_blank" rel="noreferrer">
              원문 기사 열기
            </a>
          </p>
          <p className="hint">
            상태:{" "}
            {article.status === "IN_REVIEW"
              ? "검토 대기 (번역 완료)"
              : article.status}{" "}
            · 모델: {config?.model ?? "확인 중"}
          </p>
          <div className="detail-actions">
            <button
              type="button"
              disabled={busy || !allowed || !config?.configured}
              onClick={handleTranslate}
            >
              {busy
                ? "번역 중…"
                : hasTranslation
                  ? "다시 번역하기"
                  : "번역하기"}
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                setError("");
                setRefresh((value) => value + 1);
              }}
            >
              결과 새로고침
            </button>
          </div>
          {config && !config.configured && (
            <p className="hint">
              서버에 API 키를 설정하고 백엔드를 재시작해 주세요.
            </p>
          )}
          {busy && (
            <p role="status">기사 제목·본문·캡션을 번역하고 있습니다.</p>
          )}
          <p className="hint">
            번역 결과는 검토 대기로 저장됩니다. 이 화면에서는 수정·승인·게시하지
            않습니다.
          </p>
          {article.contentBlocks.map((block, index) => {
            if (block.type === "image") {
              const image = article.images.find(
                (item) => item.id === block.imageId,
              );
              return (
                image && (
                  <section key={`image-${index}`} className="comparison-block">
                    <h2>이미지·캡션</h2>
                    <img
                      className="comparison-image"
                      src={image.url}
                      alt={image.captionKo ?? ""}
                    />
                    <div className="comparison-columns">
                      <div>
                        <h3>원문 캡션</h3>
                        <p>{image.captionKo ?? "캡션 없음"}</p>
                      </div>
                      <div>
                        <h3>영문 캡션</h3>
                        <p>
                          {image.captionEn ??
                            (image.captionKo ? "번역 전" : "캡션 없음")}
                        </p>
                      </div>
                    </div>
                  </section>
                )
              );
            }
            return (
              <section key={block.id} className="comparison-block">
                <h2>
                  {block.type === "title"
                    ? "제목"
                    : block.type === "subtitle"
                      ? "부제"
                      : "본문"}
                </h2>
                <div className="comparison-columns">
                  <div>
                    <h3>원문 (KO)</h3>
                    <p>{block.textKo}</p>
                  </div>
                  <div>
                    <h3>번역 (EN)</h3>
                    <p>{block.textEn ?? "번역 전"}</p>
                  </div>
                </div>
              </section>
            );
          })}
        </>
      )}
    </main>
  );
}
