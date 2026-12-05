import { useState } from "react";
import { Link } from "react-router";
import { asApiError } from "../utils/apiError";
import { getErrorGuide } from "../utils/errorGuides";
import type { ErrorContext } from "../utils/errorGuides";

export default function ErrorNotice({
  error,
  context,
  articleId,
  onRetry,
  onRefresh,
  onReview,
  onSourceDate,
  onCheckPublication,
  onCategory,
}: {
  error: unknown;
  context: ErrorContext;
  articleId?: string;
  onRetry?: () => void;
  onRefresh?: () => void;
  onReview?: () => void;
  onSourceDate?: () => void;
  onCheckPublication?: () => void;
  onCategory?: () => void;
}) {
  const [copied, setCopied] = useState(false);
  const info = asApiError(error);
  const guide = getErrorGuide(info.code, context);
  const action =
    guide.action === "retry"
      ? onRetry
      : guide.action === "refresh"
        ? onRefresh
        : guide.action === "review"
          ? onReview
          : guide.action === "source-date"
            ? onSourceDate
            : guide.action === "category"
              ? onCategory
              : guide.action === "publication"
                ? onCheckPublication
                : undefined;
  return (
    <div className="error-notice" role="alert">
      <strong>{guide.title}</strong>
      <p className="preserve-lines">{info.message}</p>
      <p>{guide.instruction}</p>
      <div className="error-actions">
        {action && <button onClick={action}>{guide.label}</button>}
        {!action &&
          (guide.action === "review" ||
            guide.action === "source-date" ||
            guide.action === "category") &&
          articleId && (
            <Link to={`/translate?ids=${articleId}`}>{guide.label}</Link>
          )}
        {!action && guide.action === "publication" && (
          <Link to="/publications">게시 현황 열기</Link>
        )}
        <details>
          <summary>오류 정보</summary>
          <p>
            코드: {info.code}
            {articleId ? ` · 기사: ${articleId}` : ""}
            {info.validationReason
              ? ` · 검증 사유: ${info.validationReason}`
              : ""}
          </p>
          <button
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(
                  JSON.stringify(
                    {
                      code: info.code,
                      message: info.message,
                      validationReason: info.validationReason,
                      articleId,
                      at: new Date().toISOString(),
                    },
                    null,
                    2,
                  ),
                );
                setCopied(true);
              } catch {
                setCopied(false);
              }
            }}
          >
            {copied ? "복사됨" : "오류 정보 복사"}
          </button>
        </details>
      </div>
    </div>
  );
}
