import { createHash, randomUUID } from 'node:crypto';
import type {
  ArticleResponse,
  ReviewEntity,
  ReviewIssue,
} from '../articles/article.types.js';
import {
  toReviewEntities,
  toReviewIssues,
} from '../articles/validation/review-issues.validator.js';
import type {
  GlossaryEntry,
  TranslatedItem,
} from '../translation/llm.client.js';
import { ORG_UNITS } from '../translation/org-units.js';
import {
  completeEntityOccurrences,
  nameSpans,
  normalizeName,
  matchingOrgUnits,
  isGeneratedOrgUnitIssue,
} from './entity-operations.js';
import type { ReviewSegment } from './entity-operations.js';
import {
  matchesPreviousEntity,
  officialOrganization,
} from '../translation/organization-names.js';

export function articleSegments(
  article: Pick<ArticleResponse, 'contentBlocks' | 'images'>,
): ReviewSegment[] {
  return article.contentBlocks.flatMap((block) => {
    if (block.type !== 'image')
      return [
        { key: `text:${block.id}`, ko: block.textKo, en: block.textEn ?? '' },
      ];
    const image = article.images.find((entry) => entry.id === block.imageId);
    return image
      ? [
          {
            key: `image:${image.id}`,
            ko: image.captionKo ?? '',
            en: image.captionEn ?? '',
          },
        ]
      : [];
  });
}

export function reviewIssueDisplayReason(
  issue: ReviewIssue,
  entity: ReviewEntity | undefined,
  segments: ReviewSegment[],
): string {
  if (issue.category !== 'name' || !entity) return issue.reason;
  const sourceUnclear =
    /원문.*(?:확인되지|확인할 수 없|제시되지|명시되지|밝혀지지|없[습다])/u;
  if (entity.kind === 'person') {
    return issue.reason
      .split('\n')
      .map((line) =>
        sourceUnclear.test(line) || /본인(?:이|의)?\s*(?:사용|표기)/u.test(line)
          ? '이름에 대한 영문 번역을 확인해 주세요.'
          : line,
      )
      .filter((line, index, lines) => lines.indexOf(line) === index)
      .join('\n');
  }
  if (entity.kind !== 'organization' || entity.officialSource || issue.expected)
    return issue.reason;

  const campusPrefix =
    /(?:^|[^\p{L}\p{N}])(?:본교|교내|서강대학교|서강대)(?:의)?\s+(?:일반대학원\s+)?$/u;
  const unit = entity.source.replace(
    /^(?:본교|교내|서강대학교|서강대)(?:의)?\s+(?:일반대학원\s+)?/u,
    '',
  );
  const campusUnit =
    unit !== entity.source ||
    segments.some(({ ko }) => {
      const offset = ko.indexOf(entity.source);
      return offset >= 0 && campusPrefix.test(ko.slice(0, offset));
    });
  if (!campusUnit || officialOrganization(unit)) return issue.reason;
  return issue.reason
    .split('\n')
    .map((line) =>
      sourceUnclear.test(line) ? '직제기구표에서 찾아볼 수 없습니다.' : line,
    )
    .filter((line, index, lines) => lines.indexOf(line) === index)
    .join('\n');
}

const normalizeSource = (text: string) => text.replace(/[\s.·∙・‧]/g, '');
function stableId(key: string) {
  const hex = createHash('sha256').update(key).digest('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

function quotedExpressions(reason: string): string[] {
  return [
    ...reason.matchAll(
      /"([^"\r\n]+)"|“([^”\r\n]+)”|‘([^’\r\n]+)’|'([^'\r\n]+)'|「([^」\r\n]+)」|『([^』\r\n]+)』/g,
    ),
  ].flatMap((match) =>
    match
      .slice(1)
      .filter((text): text is string => typeof text === 'string')
      .map((text) => text.trim()),
  );
}

function orgUnitLocations(segments: ReviewSegment[]) {
  const locations = new Map<string, ReviewSegment[]>();
  for (const segment of segments) {
    for (const unit of matchingOrgUnits(segment.ko, ORG_UNITS)) {
      const matching = locations.get(unit.ko) ?? [];
      matching.push(segment);
      locations.set(unit.ko, matching);
    }
  }
  return locations;
}

// The first source occurrence owns the only checkbox, independent of where
// the model first reported a warning or whether stored metadata is legacy.
function normalizeReviewLocations(
  issues: ReviewIssue[],
  original: ReviewEntity[],
  segments: ReviewSegment[],
) {
  const locationsByUnit = orgUnitLocations(segments);
  const sourceLocations = (source: string) => {
    const unit = ORG_UNITS.find(
      (unit) => normalizeSource(unit.ko) === normalizeSource(source),
    );
    return locationsByUnit.get(unit?.ko ?? source) ?? [];
  };
  // Remove old inferred locations in subject-only paragraphs before completing
  // occurrences, so bulk name edits cannot rewrite ordinary research terms.
  original = original.flatMap((entity) => {
    const automatic =
      entity.identity.startsWith('official:') ||
      !!entity.officialSource ||
      issues.some(
        (issue) =>
          issue.entityId === entity.id && isGeneratedOrgUnitIssue(issue),
      );
    if (!automatic) return [entity];
    const keys = new Set(
      sourceLocations(entity.officialSource ?? entity.source).map(
        (segment) => segment.key,
      ),
    );
    if (!segments.length) return [entity];
    if (
      !keys.size &&
      !issues.some(
        (issue) =>
          issue.entityId === entity.id && !isGeneratedOrgUnitIssue(issue),
      )
    )
      return [];
    return [
      {
        ...entity,
        occurrences: entity.occurrences.filter((occurrence) =>
          keys.has(occurrence.key),
        ),
      },
    ];
  });
  // Recheck old automatic glossary warnings against department context. Keep
  // human/model uncertainties, but retire false checks without retranslating.
  const retained = issues.flatMap((issue) => {
    if (!segments.length || !isGeneratedOrgUnitIssue(issue)) return [issue];
    const unit = ORG_UNITS.find(
      (unit) => normalizeSource(unit.ko) === normalizeSource(issue.source!),
    );
    if (!unit) return [issue];
    const entity = original.find((entity) => entity.id === issue.entityId);
    const expected = entity?.canonicalEn ?? issue.expected!;
    const locations = sourceLocations(unit.ko);
    const missing = locations.some(
      (segment) =>
        !nameSpans(normalizeName(segment.en), normalizeName(expected)).length &&
        !entity?.occurrences.some(
          (occurrence) =>
            occurrence.key === segment.key && occurrence.role === 'alias',
        ),
    );
    return missing
      ? [
          {
            ...issue,
            key: locations[0].key,
            keys: locations.map((segment) => segment.key),
          },
        ]
      : [];
  });
  const retiredEntityIds = new Set(
    issues
      .filter(
        (issue) =>
          isGeneratedOrgUnitIssue(issue) &&
          !retained.some((current) => current.id === issue.id),
      )
      .map((issue) => issue.entityId),
  );
  const entities = completeEntityOccurrences(
    segments,
    original.filter(
      (entity) =>
        !(
          retiredEntityIds.has(entity.id) &&
          entity.identity.startsWith('official:') &&
          !entity.occurrences.length &&
          !retained.some((issue) => issue.entityId === entity.id)
        ),
    ),
  );
  issues = retained;
  const order = new Map(segments.map((segment, index) => [segment.key, index]));
  const grouped = new Map<string, ReviewIssue>();
  for (const issue of issues) {
    const entity = entities.find((entry) => entry.id === issue.entityId);
    const identity = entity ? `entity:${entity.id}` : `issue:${issue.id}`;
    const existing = grouped.get(identity);
    const sourceKeys =
      entity &&
      !entities.some(
        (other) =>
          other.id !== entity.id &&
          normalizeSource(other.source) === normalizeSource(entity.source),
      )
        ? (ORG_UNITS.some(
            (unit) =>
              normalizeSource(unit.ko) ===
              normalizeSource(entity.officialSource ?? entity.source),
          )
            ? sourceLocations(entity.officialSource ?? entity.source)
            : segments.filter((segment) =>
                normalizeSource(segment.ko).includes(
                  normalizeSource(entity.source),
                ),
              )
          ).map((segment) => segment.key)
        : [];
    const keys = [
      ...new Set([
        ...(existing?.keys ?? (existing ? [existing.key] : [])),
        ...(issue.keys ?? [issue.key]),
        ...(entity?.occurrences.map((occurrence) => occurrence.key) ?? []),
        ...sourceKeys,
      ]),
    ].sort(
      (a, b) =>
        (order.get(a) ?? Number.MAX_SAFE_INTEGER) -
        (order.get(b) ?? Number.MAX_SAFE_INTEGER),
    );
    if (existing) {
      existing.keys = keys;
      existing.key = keys[0] ?? existing.key;
      existing.resolved &&= issue.resolved;
      if (!existing.reason.includes(issue.reason))
        existing.reason += `\n${issue.reason}`;
    } else {
      grouped.set(identity, {
        ...issue,
        ...(entity || issue.keys ? { key: keys[0] ?? issue.key, keys } : {}),
      });
    }
  }
  return {
    issues: [...grouped.values()].sort(
      (a, b) =>
        (order.get(a.key) ?? Number.MAX_SAFE_INTEGER) -
        (order.get(b.key) ?? Number.MAX_SAFE_INTEGER),
    ),
    entities,
  };
}

export function readArticleReview(value: unknown, segments: ReviewSegment[]) {
  const issues = toReviewIssues(value);
  const stored = toReviewEntities(value);
  if (stored.length || !Array.isArray(value))
    return normalizeReviewLocations(issues, stored, segments);
  const locationsByUnit = orgUnitLocations(segments);
  const entities: ReviewEntity[] = [];
  const grouped = new Map<string, ReviewIssue>();
  for (const issue of issues) {
    const quoted = quotedExpressions(issue.reason);
    const source = issue.source ?? quoted.find((text) => /[가-힣]/.test(text));
    const english =
      issue.translation ??
      quoted.find((text) => /[a-zA-Z]/.test(text) && !/[가-힣]/.test(text));
    const official = source
      ? ORG_UNITS.find(
          (entry) => normalizeSource(entry.ko) === normalizeSource(source),
        )
      : undefined;
    // Legacy text does not establish identity for differing person spellings.
    const identity =
      source && english
        ? `legacy:${normalizeSource(source)}:${official ? 'official' : normalizeName(english)}`
        : `reason:${issue.reason.trim()}`;
    const previous = grouped.get(identity);
    if (previous) {
      previous.keys = [
        ...new Set([...(previous.keys ?? [previous.key]), issue.key]),
      ];
      previous.resolved = previous.resolved && issue.resolved;
      if (!previous.reason.includes(issue.reason))
        previous.reason += `\n${issue.reason}`;
      continue;
    }
    const next = { ...issue };
    grouped.set(identity, next);
    if (!source || !english) continue;
    const entity: ReviewEntity = {
      id: issue.id,
      identity,
      kind: official ? 'organization' : 'term',
      source,
      canonicalEn: official?.en ?? (issue.resolved ? english : null),
      confirmed: !!official || issue.resolved,
      occurrences: (official
        ? (locationsByUnit.get(official.ko) ?? [])
        : segments.filter((segment) =>
            normalizeSource(segment.ko).includes(normalizeSource(source)),
          )
      ).flatMap((segment) =>
        nameSpans(segment.en, english).map((span) => ({
          ...span,
          key: segment.key,
          text: english,
          role: 'name' as const,
        })),
      ),
    };
    if (official && english !== official.en) {
      for (const segment of locationsByUnit.get(official.ko) ?? []) {
        entity.occurrences.push(
          ...nameSpans(segment.en, official.en).map((span) => ({
            ...span,
            key: segment.key,
            text: official.en,
            role: 'name' as const,
          })),
        );
      }
    }
    entities.push(entity);
    Object.assign(next, {
      entityId: entity.id,
      category: 'name',
      source,
      translation: english,
      keys: [
        ...new Set([
          issue.key,
          ...entity.occurrences.map((occurrence) => occurrence.key),
        ]),
      ],
      ...(official ? { expected: official.en } : {}),
    });
  }
  // Official names already in old translations also participate in bulk editing.
  for (const unit of [...ORG_UNITS].sort((a, b) => b.en.length - a.en.length)) {
    if (
      entities.some(
        (entity) => normalizeSource(entity.source) === normalizeSource(unit.ko),
      )
    )
      continue;
    const occurrences = (locationsByUnit.get(unit.ko) ?? []).flatMap(
      (segment) =>
        nameSpans(segment.en, unit.en)
          .filter(
            (span) =>
              !entities.some((entity) =>
                entity.occurrences.some(
                  (other) =>
                    other.key === segment.key &&
                    other.start < span.end &&
                    other.end > span.start,
                ),
              ),
          )
          .map((span) => ({
            ...span,
            key: segment.key,
            text: unit.en,
            role: 'name' as const,
          })),
    );
    if (occurrences.length)
      entities.push({
        id: stableId(`official:${unit.ko}`),
        identity: `official:${unit.ko}`,
        kind: 'organization',
        source: unit.ko,
        canonicalEn: unit.en,
        confirmed: true,
        occurrences,
      });
  }
  return normalizeReviewLocations([...grouped.values()], entities, segments);
}

export function buildTranslationReview(
  result: TranslatedItem[],
  glossary: GlossaryEntry[],
  previousIssues: ReviewIssue[],
  previousEntities: ReviewEntity[],
  officialChecks: { key: string; unit: GlossaryEntry }[],
  segments: ReviewSegment[] = [],
) {
  let entities: ReviewEntity[] = [];
  const reasons = new Map<string, Set<string>>();
  const issues: ReviewIssue[] = [];
  const usedPreviousIds = new Set<string>();
  const mentions = result.flatMap((item) => item.entities ?? []);
  const keyOf = (id: string) => (id.startsWith('image:') ? id : `text:${id}`);
  for (const item of result) {
    for (const mention of item.entities ?? []) {
      const source = mention.canonicalSource ?? mention.source;
      let entity = entities.find(
        (entry) => entry.identity === mention.entityKey,
      );
      if (!entity) {
        const sameSource = previousEntities.filter((entry) =>
          matchesPreviousEntity(entry, mention),
        );
        const ambiguous =
          new Set(
            mentions
              .filter(
                (candidate) =>
                  candidate.kind === mention.kind &&
                  normalizeSource(
                    candidate.canonicalSource ?? candidate.source,
                  ) === normalizeSource(source),
              )
              .map((candidate) => candidate.entityKey),
          ).size > 1;
        const old =
          previousEntities.find(
            (entry) =>
              entry.identity === mention.entityKey &&
              mentions.some(
                (candidate) =>
                  candidate.entityKey === mention.entityKey &&
                  matchesPreviousEntity(entry, candidate),
              ),
          ) ??
          (!ambiguous && sameSource.length === 1 ? sameSource[0] : undefined);
        const reusable = old && !usedPreviousIds.has(old.id) ? old : undefined;
        if (reusable) usedPreviousIds.add(reusable.id);
        const official =
          mention.canonicalSource === null
            ? undefined
            : glossary.find(
                (entry) =>
                  normalizeSource(entry.ko) === normalizeSource(source),
              );
        entity = {
          id: reusable?.id ?? randomUUID(),
          identity: mention.entityKey,
          kind: mention.kind,
          source,
          canonicalEn: reusable?.confirmed
            ? reusable.canonicalEn
            : (official?.en ?? null),
          confirmed: !!reusable?.confirmed || !!official,
          ...(mention.canonicalSource
            ? { officialSource: mention.canonicalSource }
            : {}),
          occurrences: [],
        };
        entities.push(entity);
      }
      const span = nameSpans(item.textEn, mention.translation)[
        mention.occurrence
      ];
      if (!span)
        throw new Error('번역된 명칭의 등장 위치가 올바르지 않습니다.');
      entity.occurrences.push({
        ...span,
        key: keyOf(item.id),
        text: mention.translation,
        role: mention.role,
      });
      if (mention.reason.trim()) {
        const list = reasons.get(entity.id) ?? new Set<string>();
        list.add(mention.reason.trim());
        reasons.set(entity.id, list);
      }
    }
  }
  entities = completeEntityOccurrences(segments, entities);
  for (const check of officialChecks) {
    let entity = entities.find(
      (entry) =>
        normalizeSource(entry.source) === normalizeSource(check.unit.ko),
    );
    if (
      entity?.occurrences.some(
        (occurrence) =>
          occurrence.key === check.key && occurrence.role === 'alias',
      )
    )
      continue;
    if (!entity) {
      const old = previousEntities.find(
        (entry) =>
          normalizeSource(entry.source) === normalizeSource(check.unit.ko),
      );
      entity = {
        id: old?.id ?? randomUUID(),
        identity: old?.identity ?? `official:${check.unit.ko}`,
        kind: 'organization',
        source: check.unit.ko,
        canonicalEn: check.unit.en,
        confirmed: true,
        occurrences: [],
      };
      entities.push(entity);
    }
    const list = reasons.get(entity.id) ?? new Set<string>();
    list.add(
      `직제기구표 공식 영문명이 번역문에 없습니다: "${check.unit.ko}" → "${check.unit.en}"`,
    );
    reasons.set(entity.id, list);
  }
  for (const entity of entities) {
    const names = entity.occurrences.filter(
      (occurrence) => occurrence.role === 'name',
    );
    const spellings = [
      ...new Set(names.map((occurrence) => normalizeName(occurrence.text))),
    ];
    const old = previousIssues.find((issue) => issue.entityId === entity.id);
    const list = reasons.get(entity.id) ?? new Set<string>();
    if (!entity.confirmed && !list.size && spellings.length === 1) {
      entity.canonicalEn = names[0].text;
      entity.confirmed = true;
    }
    const mismatch =
      spellings.length > 1 ||
      (!!entity.canonicalEn &&
        names.some(
          (occurrence) =>
            normalizeName(occurrence.text) !==
            normalizeName(entity.canonicalEn!),
        ));
    if (spellings.length > 1)
      list.add(
        `"${entity.source}"의 영문 표기가 여러 가지입니다: ${[...new Set(names.map((occurrence) => occurrence.text))].join(' / ')}`,
      );
    if (mismatch && entity.canonicalEn)
      list.add(
        `"${entity.source}"을 확정 표기 "${entity.canonicalEn}"과 일치시켜 주세요.`,
      );
    const checks = officialChecks.filter(
      (check) =>
        normalizeSource(check.unit.ko) === normalizeSource(entity.source) &&
        !entity.occurrences.some(
          (occurrence) =>
            occurrence.key === check.key && occurrence.role === 'alias',
        ),
    );
    const keys = [
      ...new Set([
        ...entity.occurrences.map((occurrence) => occurrence.key),
        ...checks.map((check) => check.key),
      ]),
    ];
    const unchanged =
      old?.resolved && !mismatch && !checks.length && entity.confirmed;
    if (
      (list.size && (!entity.confirmed || mismatch || checks.length)) ||
      old
    ) {
      if (keys.length)
        issues.push({
          id: old?.id ?? randomUUID(),
          key: keys[0],
          keys,
          entityId: entity.id,
          category: 'name',
          source: entity.source,
          translation: [
            ...new Set(names.map((occurrence) => occurrence.text)),
          ].join(' / '),
          reason:
            [...list].join('\n') ||
            old?.reason ||
            `"${entity.source}"의 영문 표기를 확인해 주세요.`,
          resolved: !!unchanged,
          ...(entity.canonicalEn ? { expected: entity.canonicalEn } : {}),
        });
    }
  }
  const generic = new Map<string, ReviewIssue>();
  for (const item of result) {
    for (const warning of item.issues) {
      const structured = typeof warning !== 'string';
      const reason = structured ? warning.reason.trim() : warning.trim();
      if (!reason) continue;
      const identity = structured
        ? `${warning.category}:${warning.source}:${warning.translation}`
        : reason;
      const key = keyOf(item.id);
      const existing = generic.get(identity);
      if (existing) {
        existing.keys = [
          ...new Set([...(existing.keys ?? [existing.key]), key]),
        ];
        continue;
      }
      const old = previousIssues.find(
        (issue) =>
          !issue.entityId && issue.reason === reason && issue.key === key,
      );
      const issue: ReviewIssue = {
        id: old?.id ?? randomUUID(),
        key,
        reason,
        resolved: false,
        ...(structured
          ? {
              category: warning.category,
              source: warning.source,
              translation: warning.translation,
            }
          : {}),
      };
      generic.set(identity, issue);
    }
  }
  issues.push(...generic.values());
  return normalizeReviewLocations(issues, entities, segments);
}
