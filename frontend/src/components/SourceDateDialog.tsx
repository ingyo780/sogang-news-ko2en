import { useState } from "react";
import WorkspaceDialog from "./WorkspaceDialog";
import ErrorNotice from "./ErrorNotice";
import { asApiError, ApiError } from "../utils/apiError";
import type { Article } from "../types";

export default function SourceDateDialog({
  article,
  onSave,
  onClose,
  onRefresh,
  inline = false,
}: {
  article: Article;
  onSave: (date: string) => Promise<void>;
  onClose: () => void;
  onRefresh: () => void;
  inline?: boolean;
}) {
  const [value, setValue] = useState(
    article.publishedAt
      ? new Date(Date.parse(article.publishedAt) + 9 * 3600000)
          .toISOString()
          .slice(0, 19)
      : "",
  );
  const [busy, setBusy] = useState(false);
  const [maximum] = useState(() =>
    new Date(Date.now() + 9 * 3600000).toISOString().slice(0, 19),
  );
  const [error, setError] = useState<ApiError | null>(null);
  const fields = (
    <>
      <p>
        <a href={article.sourceUrl} target="_blank" rel="noreferrer">
          원문 기사에서 게시일 확인
        </a>
      </p>
      <label htmlFor="source-date">원문 게시일시 (한국시간)</label>
      <input
        id="source-date"
        type="datetime-local"
        step="1"
        max={maximum}
        value={value}
        disabled={busy}
        onChange={(event) => setValue(event.target.value)}
      />
      <p className="hint">
        원문의 날짜를 그대로 입력하세요. 원문에 날짜만 있으면 시각은 00:00으로
        입력하세요. 게시일을 변경하면 검사 완료를 다시 진행합니다.
      </p>
      {error && (
        <ErrorNotice
          error={error}
          context="review"
          onRefresh={() => {
            onClose();
            onRefresh();
          }}
        />
      )}
      <div className="dialog-actions">
        <button disabled={busy} onClick={onClose}>
          취소
        </button>
        <button
          className="primary-button"
          disabled={busy || !value}
          onClick={async () => {
            setBusy(true);
            setError(null);
            try {
              await onSave(new Date(`${value}+09:00`).toISOString());
            } catch (error) {
              setError(asApiError(error));
            } finally {
              setBusy(false);
            }
          }}
        >
          {busy ? "저장 중…" : "원문 게시일 저장"}
        </button>
      </div>
    </>
  );
  return inline ? (
    <div className="metadata-editor">{fields}</div>
  ) : (
    <WorkspaceDialog
      title="한국어 원문 게시일 확인"
      onClose={() => {
        if (!busy) onClose();
      }}
    >
      {fields}
    </WorkspaceDialog>
  );
}
