import type { ReviewIssue } from '../article.types.js';

// DB에 저장된 확인 필요 항목 중 모양이 맞는 것만 돌려준다
export function toReviewIssues(value: unknown): ReviewIssue[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item: unknown) =>
    item &&
    typeof item === 'object' &&
    'id' in item &&
    'key' in item &&
    'reason' in item &&
    'resolved' in item &&
    typeof item.id === 'string' &&
    typeof item.key === 'string' &&
    typeof item.reason === 'string' &&
    typeof item.resolved === 'boolean'
      ? [
          {
            id: item.id,
            key: item.key,
            reason: item.reason,
            resolved: item.resolved,
          },
        ]
      : [],
  );
}
