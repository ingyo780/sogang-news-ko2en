import type { ReviewEntity, ReviewIssue } from '../article.types.js';

// DB에 저장된 확인 필요 항목 중 모양이 맞는 것만 돌려준다
export function toReviewIssues(value: unknown): ReviewIssue[] {
  if (value && typeof value === 'object' && 'issues' in value)
    value = value.issues;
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
            ...('keys' in item &&
            Array.isArray(item.keys) &&
            item.keys.every((key) => typeof key === 'string')
              ? { keys: item.keys as string[] }
              : {}),
            ...('entityId' in item && typeof item.entityId === 'string'
              ? { entityId: item.entityId }
              : {}),
            ...('category' in item &&
            ['name', 'number', 'meaning', 'ambiguity'].includes(
              String(item.category),
            )
              ? { category: item.category as ReviewIssue['category'] }
              : {}),
            ...('source' in item && typeof item.source === 'string'
              ? { source: item.source }
              : {}),
            ...('translation' in item && typeof item.translation === 'string'
              ? { translation: item.translation }
              : {}),
            ...('expected' in item && typeof item.expected === 'string'
              ? { expected: item.expected }
              : {}),
          },
        ]
      : [],
  );
}

export function toReviewEntities(value: unknown): ReviewEntity[] {
  if (
    !value ||
    typeof value !== 'object' ||
    !('entities' in value) ||
    !Array.isArray(value.entities)
  )
    return [];
  return value.entities.filter((entity: unknown): entity is ReviewEntity => {
    if (!entity || typeof entity !== 'object') return false;
    const item = entity as Record<string, unknown>;
    return (
      typeof item.id === 'string' &&
      typeof item.identity === 'string' &&
      ['organization', 'person', 'title', 'term'].includes(String(item.kind)) &&
      typeof item.source === 'string' &&
      (item.canonicalEn === null || typeof item.canonicalEn === 'string') &&
      typeof item.confirmed === 'boolean' &&
      (item.officialSource === undefined ||
        typeof item.officialSource === 'string') &&
      Array.isArray(item.occurrences) &&
      item.occurrences.every((entry: unknown) => {
        if (!entry || typeof entry !== 'object') return false;
        const occurrence = entry as Record<string, unknown>;
        return (
          typeof occurrence.key === 'string' &&
          typeof occurrence.text === 'string' &&
          Number.isInteger(occurrence.start) &&
          Number(occurrence.start) >= 0 &&
          Number.isInteger(occurrence.end) &&
          Number(occurrence.end) > Number(occurrence.start) &&
          ['name', 'alias'].includes(String(occurrence.role))
        );
      })
    );
  });
}

// 기존 배열도 계속 읽으며 명칭 정보가 있는 기사만 버전이 있는 객체로 저장한다.
export function storeReviewMetadata(
  issues: ReviewIssue[],
  entities: ReviewEntity[],
) {
  return entities.length ? { version: 2, issues, entities } : issues;
}
