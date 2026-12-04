import type { ReviewEntity, ReviewIssue } from "../types";

const categories = {
  name: "명칭·표기",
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
  const keys = [
    ...new Set([
      ...(issue.keys ?? [issue.key]),
      ...(entity?.occurrences.map((occurrence) => occurrence.key) ?? []),
    ]),
  ];
  const spellings = entity
    ? [
        ...new Set(entity.occurrences.map((occurrence) => occurrence.text)),
      ].join(" / ")
    : issue.translation;
  return (
    <li className={done ? "is-resolved" : ""}>
      <strong>
        {done ? "✓ 확인 완료" : blockers.length ? "⚠ 수정 필요" : "⚠ 확인 필요"}{" "}
        · {categories[issue.category ?? "ambiguity"]}
        {issue.source ? ` · ${issue.source}` : ""}
      </strong>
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
      <div className="issue-actions">
        <button onClick={() => onJump(issue.key)}>
          {labelFor(issue.key)} 보기
        </button>
        <label className="inline-check">
          <input
            type="checkbox"
            checked={done}
            disabled={disabled || !!blockers.length}
            onChange={(event) => onToggle(event.target.checked)}
          />{" "}
          확인 완료
        </label>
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
        {(keys.length > 1 || !!entity?.occurrences.length) && (
          <details className="issue-locations">
            <summary>
              등장 위치 {entity?.occurrences.length || keys.length}곳
            </summary>
            <div>
              {keys.map((key) => (
                <button key={key} onClick={() => onJump(key)}>
                  {labelFor(key)}
                </button>
              ))}
            </div>
          </details>
        )}
      </div>
    </li>
  );
}
