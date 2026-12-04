import type { ReviewCheck } from "../../../backend/src/review/review-checks.ts";

export default function ReviewCheckCard({
  check,
  disabled,
  onAction,
}: {
  check: ReviewCheck;
  disabled: boolean;
  onAction: (check: ReviewCheck) => void;
}) {
  const labels = {
    edit: "영문 수정",
    name: "명칭 수정",
    category: "분류 수정",
    date: "게시일 수정",
    refresh: "최신 상태 확인",
  };
  return (
    <li className={check.resolved ? "is-resolved" : ""}>
      <strong>
        {check.resolved ? "✓ 확인 완료" : "⚠ 수정 필요"} · {check.label}
      </strong>
      <p>{check.message}</p>
      {!check.resolved && (
        <button disabled={disabled} onClick={() => onAction(check)}>
          {labels[check.action]}
        </button>
      )}
    </li>
  );
}
