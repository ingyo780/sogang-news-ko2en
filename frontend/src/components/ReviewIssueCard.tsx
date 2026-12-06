import type { ReviewEntity, ReviewIssue } from "../types";
import { fromControl } from "../utils/clickTarget";

const categories = {
  name: "명칭",
  number: "숫자·날짜·단위",
  meaning: "의미 누락·추가",
  ambiguity: "원문 모호성",
};

export default function ReviewIssueCard({
  issue,
  entity,
  done,
  disabled,
  labelFor,
  onToggle,
  onJump,
  onEdit,
  blockers = [],
}: {
  issue: ReviewIssue;
  entity?: ReviewEntity;
  done: boolean;
  disabled: boolean;
  labelFor: (key: string) => string;
  onToggle: (done: boolean) => void;
  onJump: (key: string) => void;
  onEdit: (entity: ReviewEntity) => void;
  blockers?: { id: string; message: string; key: string; action: string }[];
}) {
  const spellings = entity
    ? [
        ...new Set(entity.occurrences.map((occurrence) => occurrence.text)),
      ].join(" / ")
    : issue.translation;
  const target = `${labelFor(issue.key)} 위치로 이동`;
  const category = issue.category ?? "ambiguity";
  const source = issue.source ?? entity?.source;
  const title = source
    ? `${categories[category]}${category === "name" ? ": " : " · "}${source}`
    : categories[category];
  return (
    <li
      className={`review-card${done ? " is-resolved" : ""}`}
      title={target}
      onClick={(event) => {
        if (!fromControl(event)) onJump(issue.key);
      }}
    >
      {/* 박스 어디를 눌러도 이동하고, 키보드로는 제목에서 이동한다 */}
      <button
        type="button"
        className="review-card-title"
        aria-label={`${title}, ${target}`}
        onClick={() => onJump(issue.key)}
      >
        {title}
      </button>
      {spellings && (
        <p>
          {entity ? "현재 표기" : "검토 당시 번역"}: {spellings}
        </p>
      )}
      {(entity?.canonicalEn ?? issue.expected) && (
        <p>확정 표기: {entity?.canonicalEn ?? issue.expected}</p>
      )}
      <p className="preserve-lines">{issue.reason}</p>
      {blockers.map((check) => (
        <p className="error" key={check.id}>
          {check.message}
        </p>
      ))}
      <div className="review-card-actions">
        {blockers.some((check) => check.action === "edit") && (
          <button
            disabled={disabled}
            onClick={() =>
              onJump(blockers.find((check) => check.action === "edit")!.key)
            }
          >
            영문 수정 위치 보기
          </button>
        )}
        {entity && (
          <button disabled={disabled} onClick={() => onEdit(entity)}>
            명칭 수정
          </button>
        )}
        <button
          type="button"
          className="confirm-toggle"
          aria-pressed={done}
          disabled={disabled || !!blockers.length}
          onClick={() => onToggle(!done)}
        >
          ✓ 확인했습니다
        </button>
      </div>
    </li>
  );
}
