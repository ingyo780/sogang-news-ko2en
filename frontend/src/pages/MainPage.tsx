import { useRef, useState } from "react";
import type { FormEvent } from "react";
import { collectArticle, summarizeArticle } from "../api/articles";
import ArticleList from "../components/ArticleList";
import TranslationPanel from "../components/TranslationPanel";
import type { ArticleSummary } from "../types";
import { normalizeArticleUrl } from "../utils/articleUrl";

function MainPage() {
  const [mode, setMode] = useState<"url" | "period">("url");
  const [url, setUrl] = useState("");
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [articles, setArticles] = useState<ArticleSummary[]>([]);
  const [selectedUrls, setSelectedUrls] = useState<string[]>([]);
  const [loading, setLoading] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [highlightedId, setHighlightedId] = useState<string | null>(null);
  const collecting = useRef(false);

  async function handleCollect(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (collecting.current || mode !== "url") return;
    setError("");
    setNotice("");
    setHighlightedId(null);
    let normalized: string;
    try {
      normalized = normalizeArticleUrl(url);
    } catch (error) {
      setError((error as Error).message);
      return;
    }
    const existing = articles.find(
      (article) => article.sourceUrl === normalized,
    );
    if (existing) {
      setHighlightedId(existing.id);
      setNotice("이미 목록에 있는 기사입니다. 해당 행을 표시했습니다.");
      return;
    }
    collecting.current = true;
    setLoading(true);
    try {
      const article = await collectArticle(normalized);
      setArticles((current) =>
        current.some((item) => item.id === article.id)
          ? current
          : [...current, article],
      );
      setHighlightedId(article.id);
      setNotice("기사를 가져왔습니다. 번역할 기사를 선택해 주세요.");
    } catch (error) {
      setError(
        `${error instanceof Error ? error.message : "기사 수집에 실패했습니다."} 입력한 URL을 확인한 후 다시 시도해 주세요.`,
      );
    } finally {
      collecting.current = false;
      setLoading(false);
    }
  }

  function toggleArticle(sourceUrl: string) {
    setSelectedUrls((current) =>
      current.includes(sourceUrl)
        ? current.filter((item) => item !== sourceUrl)
        : [...current, sourceUrl],
    );
  }

  const targets = selectedUrls.flatMap((sourceUrl) => {
    const article = articles.find((article) => article.sourceUrl === sourceUrl);
    return article ? [article] : [];
  });

  return (
    <main>
      <h1>기사 수집 및 번역 준비</h1>
      <p className="page-description">
        기사를 가져온 후 번역할 기사를 선택해 주세요.
      </p>
      <div className="workspace">
        <section className="panel" aria-labelledby="collection-heading">
          <h2 id="collection-heading">기사 수집</h2>
          <div className="mode-switch" role="group" aria-label="수집 방식">
            <button
              type="button"
              aria-pressed={mode === "url"}
              onClick={() => setMode("url")}
            >
              URL 입력
            </button>
            <button
              type="button"
              aria-pressed={mode === "period"}
              onClick={() => setMode("period")}
            >
              기간 선택
            </button>
          </div>
          <form onSubmit={handleCollect}>
            <div hidden={mode !== "url"}>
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
            </div>
            <div hidden={mode !== "period"}>
              <div className="date-inputs">
                <label>
                  시작일
                  <input
                    type="date"
                    disabled={mode !== "period"}
                    value={startDate}
                    max={endDate || undefined}
                    onChange={(event) => setStartDate(event.target.value)}
                  />
                </label>
                <label>
                  종료일
                  <input
                    type="date"
                    disabled={mode !== "period"}
                    value={endDate}
                    min={startDate || undefined}
                    onChange={(event) => setEndDate(event.target.value)}
                  />
                </label>
              </div>
              <p className="hint">
                원문 등록일 기준 · 기간 수집은 연결 예정입니다.
              </p>
            </div>
            <button
              className="collect-button"
              type="submit"
              disabled={loading || mode === "period"}
            >
              {loading ? "기사 수집 중…" : "기사 가져오기"}
            </button>
          </form>
          <div className="feedback" role="status" aria-live="polite">
            {loading ? "기사를 가져오고 있습니다. 잠시 기다려 주세요." : notice}
          </div>
          {error && (
            <p className="error" role="alert">
              {error}
            </p>
          )}
          <ArticleList
            articles={articles}
            selectedUrls={selectedUrls}
            highlightedId={highlightedId}
            onToggle={toggleArticle}
          />
          <div className="list-actions">
            <button
              type="button"
              disabled={!articles.length}
              onClick={() =>
                setSelectedUrls((current) => [
                  ...new Set([
                    ...current,
                    ...articles.map((article) => article.sourceUrl),
                  ]),
                ])
              }
            >
              전체 선택
            </button>
            <button
              type="button"
              disabled={!targets.length}
              onClick={() => setSelectedUrls([])}
            >
              전체 해제
            </button>
          </div>
        </section>
        <TranslationPanel
          targets={targets}
          onTranslated={(article) =>
            setArticles((current) =>
              current.map((item) =>
                item.id === article.id ? summarizeArticle(article) : item,
              ),
            )
          }
          onRemove={(sourceUrl) =>
            setSelectedUrls((current) =>
              current.filter((item) => item !== sourceUrl),
            )
          }
        />
      </div>
    </main>
  );
}

export default MainPage;
