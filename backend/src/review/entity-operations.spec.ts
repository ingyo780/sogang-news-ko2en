import {
  applyEntityChanges,
  entityReviewErrors,
  nameSpans,
  matchingOrgUnits,
} from './entity-operations.js';
import type { ReviewEntity } from '../articles/article.types.js';
import { ORG_UNITS } from '../translation/org-units.js';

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

describe('organization mentions in research articles', () => {
  it.each([
    'G-LAMP사업단 협의회 회장상',
    'G-LAMP 사업단협의회 회장상',
    'G-LAMP 사업단 연합회 소식',
  ])(
    'does not impose a campus unit name on a different council: %s',
    (text) => {
      expect(matchingOrgUnits(text, [{ ko: 'G-LAMP사업단' }])).toEqual([]);
    },
  );
  it.each([
    '빛과 화학 정보를 연결하고 화학 자극에 반응한다.',
    '박사학위와 수학적 모델, 물리학적 특성 및 생명과학 연구',
    '화학과학의 발전과 화학 부작용을 연구했다.',
    '화학(chemistry)은 물질을 연구하는 학문이다.',
    '화학과 물리학의 원리를 활용했다.',
    '부산대 컴공 교수 연구팀이 참여했다.',
    '연구 분야(화학)를 소개했다.',
  ])('does not treat subject words as departments: %s', (text) => {
    expect(matchingOrgUnits(text, ORG_UNITS)).toEqual([]);
  });

  it.each([
    ['화학과 박준우 교수 연구팀', ['화학']],
    ['화학 학과 박준우 교수', ['화학']],
    ['화학 전공 학생', ['화학']],
    ['박준우(화학 01) 동문', ['화학']],
    ['전공: 화학', ['화학']],
    ['발전 홍보팀이 안내했다.', ['발전홍보팀']],
    ['화학과와 물리학과의 공동 연구', ['물리학', '화학']],
    ['생명과학부는 연구했다.', ['생명과학']],
    ['서강인문콘텐츠랩과 대학언론사 소식', ['서강인문콘텐츠랩', '대학언론사']],
    ['미디어커뮤니케이션대학원 행사', ['미디어커뮤니케이션대학원']],
    [
      '미디어커뮤니케이션대학원과 커뮤니케이션대학의 행사',
      ['미디어커뮤니케이션대학원', '커뮤니케이션대학'],
    ],
  ])('recognizes actual organization context: %s', (text, names) => {
    expect(matchingOrgUnits(text, ORG_UNITS).map((unit) => unit.ko)).toEqual(
      names,
    );
  });
});
