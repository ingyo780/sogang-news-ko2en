import {
  applyEntityChanges,
  entityReviewErrors,
  nameSpans,
} from './entity-operations.js';
import type { ReviewEntity } from '../articles/article.types.js';

const entityId = '22222222-2222-4222-8222-222222222222';
function fixture() {
  const segments = [
    { key: 'text:title', ko: '홍길동', en: 'Hong Gil-dong wins' },
    {
      key: 'text:body',
      ko: '홍길동과 홍길동',
      en: "Professor Hong Gil-dong's team thanked Hong Gil-dong.",
    },
    { key: 'image:photo', ko: '홍길동 사진', en: 'Hong Gil-dong (HG)' },
  ];
  const entity: ReviewEntity = {
    id: entityId,
    identity: 'person:hong',
    kind: 'person',
    source: '홍길동',
    canonicalEn: null,
    confirmed: false,
    occurrences: segments.flatMap((segment) =>
      nameSpans(segment.en, 'Hong Gil-dong').map((span) => ({
        ...span,
        key: segment.key,
        text: 'Hong Gil-dong',
        role: 'name',
      })),
    ),
  };
  const aliasStart = segments[2].en.indexOf('HG');
  entity.occurrences.push({
    key: 'image:photo',
    text: 'HG',
    start: aliasStart,
    end: aliasStart + 2,
    role: 'alias',
  });
  return { segments, entity };
}

describe('entity-linked review edits', () => {
  it('updates title, all repeated body occurrences and caption while preserving possessives, titles and aliases', () => {
    const { segments, entity } = fixture();
    const result = applyEntityChanges(
      segments,
      segments,
      [entity],
      [{ id: entityId, textEn: 'Gil-dong Hong' }],
    );
    expect(result.segments.map((segment) => segment.en)).toEqual([
      'Gil-dong Hong wins',
      "Professor Gil-dong Hong's team thanked Gil-dong Hong.",
      'Gil-dong Hong (HG)',
    ]);
    for (const occurrence of result.entities[0].occurrences)
      expect(
        result.segments
          .find((segment) => segment.key === occurrence.key)!
          .en.slice(occurrence.start, occurrence.end),
      ).toBe(occurrence.text);
    expect(entity.canonicalEn).toBeNull();
    expect(entity.occurrences[0].text).toBe('Hong Gil-dong');
  });
  it('detects a direct text edit and propagates the name across the article', () => {
    const { segments, entity } = fixture();
    const after = segments.map((segment, index) =>
      index === 0 ? { ...segment, en: 'Gildong Hong wins' } : segment,
    );
    const result = applyEntityChanges(segments, after, [entity]);
    expect(result.entities[0].canonicalEn).toBe('Gildong Hong');
    expect(result.segments[1].en).toBe(
      "Professor Gildong Hong's team thanked Gildong Hong.",
    );
  });
  it('links matching occurrences missed by the model before applying a global edit', () => {
    const { segments, entity } = fixture();
    entity.occurrences = entity.occurrences.slice(0, 1);
    const result = applyEntityChanges(
      segments,
      segments,
      [entity],
      [{ id: entityId, textEn: 'Gildong Hong' }],
    );
    expect(result.entities[0].occurrences).toHaveLength(4);
    expect(result.segments[1].en).toBe(
      "Professor Gildong Hong's team thanked Gildong Hong.",
    );
    expect(result.segments[2].en).toBe('Gildong Hong (HG)');
  });
  it('does not replace a different person with the same English name', () => {
    const segments = [{ key: 'text:body', ko: '동명이인', en: 'Kim met Kim.' }];
    const base = {
      kind: 'person' as const,
      source: '김',
      canonicalEn: null,
      confirmed: false,
    };
    const entities: ReviewEntity[] = [
      {
        ...base,
        id: entityId,
        identity: 'first-kim',
        occurrences: [
          { key: 'text:body', text: 'Kim', start: 0, end: 3, role: 'name' },
        ],
      },
      {
        ...base,
        id: '33333333-3333-4333-8333-333333333333',
        identity: 'second-kim',
        occurrences: [
          { key: 'text:body', text: 'Kim', start: 8, end: 11, role: 'name' },
        ],
      },
    ];
    const result = applyEntityChanges(segments, segments, entities, [
      { id: entityId, textEn: 'Kim One' },
    ]);
    expect(result.segments[0].en).toBe('Kim One met Kim.');
    expect(result.entities[1].occurrences[0]).toMatchObject({
      text: 'Kim',
      start: 12,
      end: 15,
    });
  });
  it('updates offsets after ordinary sentence edits without altering other names', () => {
    const { segments, entity } = fixture();
    const after = segments.map((segment) => ({
      ...segment,
      en: `News: ${segment.en}`,
    }));
    const result = applyEntityChanges(segments, after, [entity]);
    expect(result.entities[0].occurrences[0].start).toBe(6);
    expect(result.entities[0].canonicalEn).toBeNull();
  });
  it('keeps an inserted honorific outside the name', () => {
    const { segments, entity } = fixture();
    const after = segments.map((segment, index) =>
      index === 0 ? { ...segment, en: `Professor ${segment.en}` } : segment,
    );
    const result = applyEntityChanges(segments, after, [entity]);
    expect(result.entities[0].canonicalEn).toBeNull();
    expect(result.entities[0].occurrences[0]).toMatchObject({
      start: 10,
      text: 'Hong Gil-dong',
    });
  });
  it('requires explicit name editing for ambiguous sentence rewrites', () => {
    const { segments, entity } = fixture();
    const after = segments.map((segment) => ({
      ...segment,
      en: 'A completely rewritten sentence.',
    }));
    expect(() => applyEntityChanges(segments, after, [entity])).toThrow(
      '명칭 수정',
    );
  });
  it('matches whole names and does not replace substrings inside another word', () => {
    expect(nameSpans('Park, Parkway and Park’s team', 'Park')).toEqual([
      { start: 0, end: 4 },
      { start: 18, end: 22 },
    ]);
  });
  it('blocks inconsistent full names even when every review issue is checked', () => {
    const { segments, entity } = fixture();
    entity.canonicalEn = 'Different Name';
    const errors = entityReviewErrors(segments, [entity], []);
    expect(errors[0]).toContain('Different Name');
  });
});
