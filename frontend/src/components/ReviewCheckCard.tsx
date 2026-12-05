import type { ReviewCheck } from "../../../backend/src/review/review-checks.ts";
import { fromControl } from "../utils/clickTarget";

export default function ReviewCheckCard({
  check,
  disabled,
  labelFor,
  onAction,
  onJump,
}: {
  check: ReviewCheck;
  disabled: boolean;
  labelFor: (key: string) => string;
  onAction: (check: ReviewCheck) => void;
  onJump: (key: string) => void;
}) {
  const labels = {
    edit: "영문 수정",
    name: "명칭 수정",
    category: "분류 수정",
    date: "게시일 수정",
    refresh: "최신 상태 확인",
  };
  const target = `${labelFor(check.key)} 위치로 이동`;
  return (
    <li
      className={`review-card${check.resolved ? " is-resolved" : ""}`}
      title={target}
      onClick={(event) => {
        if (!fromControl(event)) onJump(check.key);
      }}
    >
      <button
        type="button"
        className="review-card-title"
        aria-label={`${check.label}, ${target}`}
        onClick={() => onJump(check.key)}
      >
        {check.label}
      </button>
      <p>{check.message}</p>
      {!check.resolved && (
        <div className="review-card-actions">
          <button disabled={disabled} onClick={() => onAction(check)}>
            {labels[check.action]}
          </button>
        </div>
      )}
    </li>
  );
}
