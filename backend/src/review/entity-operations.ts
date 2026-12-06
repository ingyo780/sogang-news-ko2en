// Pure operations shared by the editor preview and the server's authoritative save.
import type { ReviewCheck } from './review-checks.js';
export type ReviewEntity = {
  id: string;
  identity: string;
  kind: 'organization' | 'person' | 'title' | 'term';
  source: string;
  canonicalEn: string | null;
  confirmed: boolean;
  officialSource?: string;
  occurrences: {
    key: string;
    text: string;
    start: number;
    end: number;
    role: 'name' | 'alias';
  }[];
};

export type ReviewIssue = {
  id: string;
  key: string;
  reason: string;
  resolved: boolean;
  keys?: string[];
  entityId?: string;
  category?: 'name' | 'number' | 'meaning' | 'ambiguity';
  source?: string;
  translation?: string;
  expected?: string;
};

export interface ReviewSegment {
  key: string;
  ko: string;
  en: string;
}
export interface EntityChange {
  id: string;
  textEn: string;
}

export const normalizeName = (text: string) =>
  text.toLowerCase().replace(/[‘’]/g, "'").replace(/\s+/g, ' ').trim();

// Only established, unambiguous campus abbreviations belong here. Similar
// names of unrelated institutions must never be joined by edit distance.
export const ORG_UNIT_ALIASES: Readonly<Record<string, string>> = {
  컴공: '컴퓨터공학',
  컴공과: '컴퓨터공학',
  전자과: '전자공학',
  기계과: '기계공학',
  화생공: '화공생명공학',
  화공과: '화공생명공학',
  국문과: '국어국문학',
};

export function isOtherUniversity(before: string): boolean {
  const institution =
    /(?:^|[^\p{L}\p{N}])([가-힣A-Za-z]+대학교|서울대|연세대|고려대|성균관대|한양대|중앙대|경희대|이화여대|부산대|경북대|전남대|충남대|KAIST|POSTECH)\s*(?:의\s*)?$/iu.exec(
      before,
    )?.[1];
  return !!institution && !institution.includes('서강');
}

// The organization chart also contains bare subject names such as 화학 and 사학.
// Require department/major context instead of treating ordinary subject words
// or substrings of 박사학위 and 화학적 as university organizations.
export function matchingOrgUnits<T extends { ko: string }>(
  text: string,
  units: T[],
): T[] {
  const found = new Set(
    matchingOrgUnitMentions(text, units).map(({ unit }) => unit),
  );
  return units.filter((unit) => found.has(unit));
}

export function matchingOrgUnitMentions<T extends { ko: string }>(
  source: string,
  units: T[],
): { unit: T; start: number; end: number }[] {
  const claimed: { unit: T; start: number; end: number }[] = [];
  for (const unit of [...units].sort(
    (a, b) => b.ko.replace(/\s/g, '').length - a.ko.replace(/\s/g, '').length,
  )) {
    const canonical = unit.ko.replace(/[\s.·∙・‧]/g, '');
    const forms = [
      canonical,
      ...Object.entries(ORG_UNIT_ALIASES)
        .filter(([, target]) => target === canonical)
        .map(([alias]) => alias),
    ].sort((a, b) => b.length - a.length);
    for (const name of forms) {
      if (!name) continue;
      const pattern = new RegExp(
        Array.from(name)
          .map((character) => character.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
          .join('[\\s.·∙・‧]*'),
        'gu',
      );
      const complete =
        /(?:대학원|대학|학부|학과|전공|처|팀|센터|연구소|상담소|실|단|관|부|원|장|위원회|회의|기숙사|학사|언론사|랩)$/.test(
          name,
        );
      for (const match of source.matchAll(pattern)) {
        const start = match.index;
        const end = start + match[0].length;
        if (claimed.some((span) => span.start < end && span.end > start))
          continue;
        const before = source.slice(0, start);
        const after = source.slice(end);
        if (/[\p{L}\p{N}]$/u.test(before)) continue;
        if (isOtherUniversity(before)) continue;
        const tail = after.replace(/^\s+/, '');
        // A council/association made up of units is a separate organization.
        if (/^(?:협의회|연합회|협회)/u.test(tail)) continue;
        const suffix =
          /^(학과|학부|전공|과(?!학)|부)(?=$|[^\p{L}\p{N}]|[은는이가을를의와과도만]|에서|에게|으로|로|장|소속|담당)/u.exec(
            tail,
          )?.[1];
        // A standalone 과 can also mean "and". Require affiliation context
        // when it is followed by a space and another word.
        const department =
          suffix &&
          (suffix !== '과' ||
            !/^\s+\S/u.test(tail.slice(1)) ||
            /^과\s+(?:[가-힣]{2,4}\s+)?(?:교수|연구팀|학생|동문|소속|조교|연구원)/u.test(
              tail,
            ));
        const alumni =
          /[([（]\s*$/u.test(before) &&
          /^['’]?\d{2,4}(?=$|[^\p{L}\p{N}])/u.test(tail);
        const labeled = /(?:학과|학부|전공)\s*[:：]\s*$/u.test(before);
        const completeTail =
          !after ||
          /^[^\p{L}\p{N}]/u.test(after) ||
          /^(?:[은는이가을를의와과도만]|에서|에게|으로|로|장|소속|담당)/u.test(
            after,
          );
        const alias =
          name !== canonical &&
          completeTail &&
          /(?:본교|서강|교내|학과|학부|전공|소속|교수|연구팀|학생|동문|학번)/u.test(
            source.slice(Math.max(0, start - 30), end + 50),
          );
        if (
          !(complete ? completeTail : department || alumni || labeled || alias)
        )
          continue;
        claimed.push({
          unit,
          start,
          end:
            !complete && department
              ? end + after.length - tail.length + suffix.length
              : end,
        });
      }
    }
  }
  return claimed.sort((a, b) => a.start - b.start);
}

export function isGeneratedOrgUnitIssue(issue: ReviewIssue) {
  return (
    !!issue.expected &&
    !!issue.source &&
    issue.reason
      .split('\n')
      .every((line) =>
        line.startsWith('직제기구표 공식 영문명이 번역문에 없습니다:'),
      )
  );
}

export function nameSpans(
  text: string,
  phrase: string,
): { start: number; end: number }[] {
  if (!phrase) return [];
  const spans: { start: number; end: number }[] = [];
  let from = 0;
  while (from < text.length) {
    const start = text.indexOf(phrase, from);
    if (start < 0) break;
    const end = start + phrase.length;
    const before = text.slice(0, start).at(-1) ?? '';
    const after = text.slice(end)[0] ?? '';
    if (
      (!/[\p{L}\p{N}]/u.test(phrase[0]) || !/[\p{L}\p{N}]/u.test(before)) &&
      (!/[\p{L}\p{N}]/u.test(phrase.at(-1)!) || !/[\p{L}\p{N}]/u.test(after))
    )
      spans.push({ start, end });
    from = end;
  }
  return spans;
}

export function completeEntityOccurrences(
  segments: ReviewSegment[],
  original: ReviewEntity[],
) {
  const entities = structuredClone(original);
  for (const entity of entities) {
    // A repeated spelling alone cannot establish identity for homonyms.
    if (
      entities.some(
        (other) =>
          other.id !== entity.id &&
          other.source.replace(/\s/g, '') === entity.source.replace(/\s/g, ''),
      )
    )
      continue;
    const names = [
      ...new Set(
        entity.occurrences
          .filter((occurrence) => occurrence.role === 'name')
          .map((occurrence) => occurrence.text),
      ),
    ];
    const officialSource =
      entity.officialSource ??
      (entity.identity.startsWith('official:') ? entity.source : undefined);
    for (const segment of segments) {
      const sourceCount = officialSource
        ? matchingOrgUnitMentions(segment.ko, [{ ko: officialSource }]).length
        : undefined;
      if (
        sourceCount === 0 ||
        (!officialSource &&
          !segment.ko
            .replace(/\s/g, '')
            .includes(entity.source.replace(/\s/g, '')))
      )
        continue;
      const occupied = (span: { start: number; end: number }) =>
        entities.some((other) =>
          other.occurrences.some(
            (occurrence) =>
              occurrence.key === segment.key &&
              occurrence.start < span.end &&
              occurrence.end > span.start,
          ),
        );
      const candidates = names.flatMap((text) =>
        nameSpans(segment.en, text).map((span) => ({ ...span, text })),
      );
      // A subject word can also occur outside the department name in English.
      if (
        sourceCount !== undefined &&
        candidates.filter((span) => !occupied(span)).length +
          entity.occurrences.filter(
            (occurrence) => occurrence.key === segment.key,
          ).length !==
          sourceCount
      )
        continue;
      for (const span of candidates) {
        if (!occupied(span))
          entity.occurrences.push({ ...span, key: segment.key, role: 'name' });
      }
    }
  }
  const order = new Map(segments.map((segment, index) => [segment.key, index]));
  for (const entity of entities)
    entity.occurrences.sort(
      (a, b) =>
        (order.get(a.key) ?? 0) - (order.get(b.key) ?? 0) || a.start - b.start,
    );
  return entities;
}

function relocate(
  before: string,
  after: string,
  occurrence: ReviewEntity['occurrences'][number],
) {
  if (before.slice(occurrence.start, occurrence.end) !== occurrence.text)
    throw new Error(
      '명칭 위치가 변경되었습니다. 최신 기사를 다시 불러와 주세요.',
    );
  if (before === after) return { ...occurrence };
  let prefix = 0;
  while (
    prefix < before.length &&
    prefix < after.length &&
    before[prefix] === after[prefix]
  )
    prefix++;
  let suffix = 0;
  while (
    suffix < before.length - prefix &&
    suffix < after.length - prefix &&
    before.at(-1 - suffix) === after.at(-1 - suffix)
  )
    suffix++;
  const oldEnd = before.length - suffix;
  const delta = after.length - before.length;
  // A retained surname can gain a given name at either boundary. Show this as
  // a name change in the editor preview; punctuation and surrounding titles
  // remain ordinary sentence edits.
  if (
    oldEnd === prefix &&
    delta > 0 &&
    (prefix === occurrence.start || prefix === occurrence.end) &&
    occurrence.role === 'name'
  ) {
    const inserted = after.slice(prefix, after.length - suffix);
    const words = inserted.trim().split(/\s+/);
    const nameLike =
      /\s/.test(inserted) &&
      words.every((word) => /^\p{Lu}[\p{L}’'.-]*$/u.test(word)) &&
      !words.some((word) =>
        /^(?:The|A|An|Professor|Prof\.?|Dr\.?|President|Dean|Director|Mr\.?|Ms\.?|Mrs\.?|Associate|Assistant|News)$/i.test(
          word,
        ),
      );
    if (nameLike)
      return {
        ...occurrence,
        text: after.slice(occurrence.start, occurrence.end + delta),
        end: occurrence.end + delta,
      };
  }
  if (occurrence.end <= prefix) return { ...occurrence };
  if (occurrence.start >= oldEnd)
    return {
      ...occurrence,
      start: occurrence.start + delta,
      end: occurrence.end + delta,
    };
  if (prefix >= occurrence.start && oldEnd <= occurrence.end) {
    const end = occurrence.end + delta;
    const text = after.slice(occurrence.start, end);
    if (text.trim()) return { ...occurrence, text, end };
  }
  const oldSpans = nameSpans(before, occurrence.text);
  const newSpans = nameSpans(after, occurrence.text);
  const index = oldSpans.findIndex((span) => span.start === occurrence.start);
  if (index >= 0 && oldSpans.length === newSpans.length)
    return { ...occurrence, ...newSpans[index] };
  throw new Error(
    `명칭 '${occurrence.text}'의 변경 범위를 확인할 수 없습니다. 명칭 수정에서 표기를 먼저 변경해 주세요.`,
  );
}

export function applyEntityChanges(
  before: ReviewSegment[],
  after: ReviewSegment[],
  original: ReviewEntity[],
  changes: EntityChange[] = [],
) {
  original = completeEntityOccurrences(before, original);
  const previous = new Map(before.map((segment) => [segment.key, segment.en]));
  const texts = new Map(after.map((segment) => [segment.key, segment.en]));
  const requested = new Map<string, string>();
  for (const change of changes) {
    if (
      !original.some((entity) => entity.id === change.id) ||
      !change.textEn.trim()
    )
      throw new Error(
        '현재 기사에 있는 명칭과 비어 있지 않은 영문 표기를 지정해 주세요.',
      );
    requested.set(change.id, change.textEn.trim());
  }
  const entities = original.map((entity) => {
    const occurrences = entity.occurrences.map((occurrence) => {
      if (!texts.has(occurrence.key))
        throw new Error('명칭이 연결된 문단 또는 캡션을 찾을 수 없습니다.');
      return relocate(
        previous.get(occurrence.key) ?? '',
        texts.get(occurrence.key)!,
        occurrence,
      );
    });
    const inferred = new Set(
      occurrences.flatMap((occurrence, index) =>
        occurrence.role === 'name' &&
        occurrence.text !== entity.occurrences[index].text
          ? [occurrence.text.trim()]
          : [],
      ),
    );
    if (inferred.size > 1)
      throw new Error(
        `'${entity.source}'의 수정 표기가 서로 다릅니다. 명칭 수정에서 하나의 표기를 지정해 주세요.`,
      );
    const replacement = requested.get(entity.id) ?? [...inferred][0];
    if (replacement) requested.set(entity.id, replacement);
    return {
      ...entity,
      occurrences,
      ...(replacement ? { canonicalEn: replacement, confirmed: true } : {}),
    };
  });
  type Replacement = { start: number; end: number; text: string };
  const replacements = new Map<string, Replacement[]>();
  for (const entity of entities) {
    const text = requested.get(entity.id);
    if (!text) continue;
    for (const occurrence of entity.occurrences) {
      if (occurrence.role === 'alias' || occurrence.text === text) continue;
      const list = replacements.get(occurrence.key) ?? [];
      list.push({ start: occurrence.start, end: occurrence.end, text });
      replacements.set(occurrence.key, list);
    }
  }
  for (const [key, list] of replacements) {
    list.sort((a, b) => a.start - b.start);
    for (let i = 1; i < list.length; i++)
      if (list[i].start < list[i - 1].end)
        throw new Error(
          '명칭의 수정 범위가 겹칩니다. 명칭 연결을 확인해 주세요.',
        );
    let text = texts.get(key)!;
    for (const replacement of [...list].reverse())
      text =
        text.slice(0, replacement.start) +
        replacement.text +
        text.slice(replacement.end);
    texts.set(key, text);
  }
  for (const entity of entities) {
    entity.occurrences = entity.occurrences.map((occurrence) => {
      let shift = 0;
      for (const replacement of replacements.get(occurrence.key) ?? []) {
        if (replacement.end <= occurrence.start)
          shift +=
            replacement.text.length - (replacement.end - replacement.start);
        else if (
          replacement.start === occurrence.start &&
          replacement.end === occurrence.end
        )
          return {
            ...occurrence,
            start: occurrence.start + shift,
            end: occurrence.start + shift + replacement.text.length,
            text: replacement.text,
          };
        else if (
          replacement.start < occurrence.end &&
          replacement.end > occurrence.start
        )
          throw new Error('서로 다른 명칭의 연결 범위가 겹칩니다.');
      }
      return {
        ...occurrence,
        start: occurrence.start + shift,
        end: occurrence.end + shift,
      };
    });
  }
  return {
    segments: after.map((segment) => ({
      ...segment,
      en: texts.get(segment.key)!,
    })),
    entities,
  };
}

export function entityReviewChecks(
  segments: ReviewSegment[],
  entities: ReviewEntity[],
  issues: ReviewIssue[],
) {
  const checks: ReviewCheck[] = [];
  const add = (
    id: string,
    key: string,
    message: string,
    entity?: ReviewEntity,
    issue?: ReviewIssue,
  ) => {
    checks.push({
      id,
      key,
      message,
      label: '명칭·표기 수정',
      code: 'REVIEW_ENTITY_INCONSISTENT',
      resolved: false,
      action: entity?.occurrences.some(
        (occurrence) => occurrence.role === 'name',
      )
        ? 'name'
        : 'edit',
      ...(entity ? { entityId: entity.id } : {}),
      ...(issue ? { issueId: issue.id } : {}),
    });
  };
  for (const entity of entities) {
    const issue = issues.find((entry) => entry.entityId === entity.id);
    const names = entity.occurrences.filter(
      (occurrence) => occurrence.role === 'name',
    );
    if (
      new Set(names.map((occurrence) => normalizeName(occurrence.text))).size >
      1
    )
      add(
        `entity-spellings:${entity.id}`,
        names[0]?.key ?? issue?.key ?? '',
        `'${entity.source}'의 영문 표기를 하나로 통일해 주세요.`,
        entity,
        issue,
      );
    if (
      entity.canonicalEn &&
      names.some(
        (occurrence) =>
          normalizeName(occurrence.text) !== normalizeName(entity.canonicalEn!),
      )
    )
      add(
        `entity-canonical:${entity.id}`,
        names.find(
          (occurrence) =>
            normalizeName(occurrence.text) !==
            normalizeName(entity.canonicalEn!),
        )!.key,
        `'${entity.source}'을 확정 표기 '${entity.canonicalEn}'으로 수정해 주세요.`,
        entity,
        issue,
      );
  }
  for (const issue of issues) {
    if (!issue.expected) continue;
    const entity = entities.find((entry) => entry.id === issue.entityId);
    const expected = entity?.canonicalEn ?? issue.expected;
    const nameKeys = new Set(
      entity?.occurrences.map((occurrence) => occurrence.key),
    );
    for (const key of issue.keys ?? [issue.key]) {
      if (nameKeys.has(key)) continue;
      const segment = segments.find((entry) => entry.key === key);
      if (
        segment &&
        isGeneratedOrgUnitIssue(issue) &&
        !matchingOrgUnits(segment.ko, [{ ko: issue.source! }]).length
      )
        continue;
      if (
        segment &&
        !nameSpans(normalizeName(segment.en), normalizeName(expected)).length
      )
        add(
          `issue-expected:${issue.id}:${key}`,
          key,
          `'${issue.source ?? '명칭'}'의 확정 표기 '${expected}'이 번역문에 필요합니다.`,
          entity,
          issue,
        );
    }
  }
  return checks;
}

export function entityReviewErrors(
  segments: ReviewSegment[],
  entities: ReviewEntity[],
  issues: ReviewIssue[],
) {
  return [
    ...new Set(
      entityReviewChecks(segments, entities, issues).map(
        (check) => check.message,
      ),
    ),
  ];
}
