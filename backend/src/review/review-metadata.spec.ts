import {
  buildTranslationReview,
  readArticleReview,
  reviewIssueDisplayReason,
} from './review-metadata.js';
import {
  storeReviewMetadata,
  toReviewEntities,
  toReviewIssues,
} from '../articles/validation/review-issues.validator.js';
import type { TranslatedItem } from '../translation/llm.client.js';
import type { ReviewEntity, ReviewIssue } from '../articles/article.types.js';
import type { ReviewSegment } from './entity-operations.js';
import { applyEntityChanges, entityReviewErrors } from './entity-operations.js';
import { randomUUID } from 'node:crypto';

function result(): TranslatedItem[] {
  return ['title', 'body', 'image:photo'].map((id) => ({
    id,
    textEn: 'Hong Gil-dong attended.',
    issues: [],
    entities: [
      {
        entityKey: 'hong-professor',
        kind: 'person',
        source: '홍길동',
        translation: 'Hong Gil-dong',
        occurrence: 0,
        role: 'name',
        reason: '"홍길동"의 공식 영문 표기를 확인해 주세요.',
      },
    ],
  }));
}

describe('article-wide review metadata', () => {
  it.each([
    [
      'person',
      '최민근',
      '최민근 교수가 발표했다.',
      '본인이 사용하는 영문 표기를 확인해야 합니다.',
      '이름에 대한 영문 번역을 확인해 주세요.',
    ],
    [
      'organization',
      '미디어커뮤니케이션학과',
      '본교 일반대학원 미디어커뮤니케이션학과 연구팀',
      '공식 영문 명칭은 원문에서 확인되지 않는다.',
      '직제기구표에서 찾아볼 수 없습니다.',
    ],
    [
      'organization',
      '한국언론정보학회',
      '한국언론정보학회가 시상했다.',
      '공식 영문 명칭은 원문에서 확인되지 않는다.',
      '공식 영문 명칭은 원문에서 확인되지 않는다.',
    ],
    [
      'organization',
      '발전홍보팀',
      '본교 발전홍보팀이 안내했다.',
      '공식 영문 명칭은 원문에서 확인되지 않는다.',
      '공식 영문 명칭은 원문에서 확인되지 않는다.',
    ],
  ] as const)(
    'describes %s %s using the relevant reference',
    (kind, source, ko, reason, expected) => {
      const issue: ReviewIssue = {
        id: 'issue',
        key: 'text:body',
        category: 'name',
        source,
        reason,
        resolved: false,
      };
      const entity: ReviewEntity = {
        id: 'entity',
        identity: 'entity',
        kind,
        source,
        canonicalEn: null,
        confirmed: false,
        occurrences: [],
      };
      expect(
        reviewIssueDisplayReason(issue, entity, [
          { key: issue.key, ko, en: '' },
        ]),
      ).toBe(expected);
    },
  );

  it('repairs spaced G-LAMP names while excluding a council award from campus name edits', () => {
    const segments = [
      {
        key: 'text:award',
        ko: 'G-LAMP 사업단 협의회 회장상을 수상했다.',
        en: 'Won the G-LAMP Council President Award.',
      },
      {
        key: 'text:body',
        ko: '본교 G-LAMP 사업단은 연구를 지원했다.',
        en: 'The G-LAMP Team supported research.',
      },
    ];
    const entity: ReviewEntity = {
      id: randomUUID(),
      identity: 'official:G-LAMP사업단',
      kind: 'organization',
      source: 'G-LAMP 사업단',
      canonicalEn: 'Sogang G-LAMP',
      confirmed: true,
      occurrences: [
        {
          key: segments[0].key,
          text: 'G-LAMP Council',
          start: 8,
          end: 22,
          role: 'name',
        },
        {
          key: segments[1].key,
          text: 'G-LAMP Team',
          start: 4,
          end: 15,
          role: 'name',
        },
      ],
    };
    const issue: ReviewIssue = {
      id: randomUUID(),
      entityId: entity.id,
      key: segments[0].key,
      keys: segments.map((segment) => segment.key),
      source: entity.source,
      translation: 'G-LAMP Team',
      expected: 'Sogang G-LAMP',
      resolved: false,
      reason:
        '직제기구표 공식 영문명이 번역문에 없습니다: "G-LAMP 사업단" → "Sogang G-LAMP"',
    };
    const review = readArticleReview(
      storeReviewMetadata([issue], [entity]),
      segments,
    );
    expect(review.issues).toHaveLength(1);
    expect(review.issues[0]).toMatchObject({
      entityId: entity.id,
      key: 'text:body',
      keys: ['text:body'],
    });
    expect(review.entities[0].occurrences).toHaveLength(1);
    const edited = applyEntityChanges(segments, segments, review.entities, [
      { id: entity.id, textEn: 'Sogang G-LAMP' },
    ]);
    expect(edited.segments[0]).toEqual(segments[0]);
    expect(edited.segments[1].en).toBe('The Sogang G-LAMP supported research.');
    expect(
      entityReviewErrors(edited.segments, edited.entities, review.issues),
    ).toEqual([]);
    expect(
      readArticleReview(
        storeReviewMetadata(review.issues, review.entities),
        segments,
      ),
    ).toEqual(review);
  });
  it('retires a council-only G-LAMP warning without retranslating or changing unrelated confirmations', () => {
    const issue: ReviewIssue = {
      id: randomUUID(),
      key: 'text:body',
      source: 'G-LAMP 사업단',
      expected: 'Sogang G-LAMP',
      resolved: false,
      reason:
        '직제기구표 공식 영문명이 번역문에 없습니다: "G-LAMP 사업단" → "Sogang G-LAMP"',
    };
    const other: ReviewIssue = {
      id: randomUUID(),
      key: 'text:body',
      reason: '수상명 확인',
      resolved: true,
    };
    const segments = [
      {
        key: 'text:body',
        ko: 'G-LAMP 사업단 협의회 회장상',
        en: 'G-LAMP Council President Award',
      },
    ];
    const review = readArticleReview([issue, other], segments);
    expect(review.issues).toEqual([other]);
    expect(
      entityReviewErrors(segments, review.entities, review.issues),
    ).toEqual([]);
  });
  function researchReview() {
    const segments = [
      {
        key: 'text:title',
        ko: '화학과 박준우 교수 연구팀, 빛과 화학 정보를 연결',
        en: 'Professor Junwoo Park of the Department of Chemistry links light and chemical information',
      },
      {
        key: 'text:body',
        ko: '화학 자극과 물리학적 특성을 연구하고 박사학위를 받았다.',
        en: 'The team studied chemical stimuli and physical properties and earned a doctorate.',
      },
      {
        key: 'image:photo',
        ko: '화학과 연구팀',
        en: 'Chemistry research team',
      },
    ];
    const entities: ReviewEntity[] = [
      {
        id: randomUUID(),
        identity: 'official:화학',
        kind: 'organization',
        source: '화학',
        canonicalEn: 'Chemistry',
        confirmed: true,
        occurrences: segments.flatMap((segment) =>
          [segment.en.includes('Chemistry') ? 'Chemistry' : 'chemical'].flatMap(
            (text) => {
              const start = segment.en.indexOf(text);
              return start < 0
                ? []
                : [
                    {
                      key: segment.key,
                      text,
                      start,
                      end: start + text.length,
                      role: 'name' as const,
                    },
                  ];
            },
          ),
        ),
      },
      {
        id: randomUUID(),
        identity: 'official:사학',
        kind: 'organization',
        source: '사학',
        canonicalEn: 'History',
        confirmed: true,
        occurrences: [],
      },
    ];
    const issues: ReviewIssue[] = entities.map((entity) => ({
      id: randomUUID(),
      key: 'text:body',
      keys: segments.map((segment) => segment.key),
      entityId: entity.id,
      source: entity.source,
      expected: entity.canonicalEn!,
      category: 'name',
      resolved: false,
      reason: `직제기구표 공식 영문명이 번역문에 없습니다: "${entity.source}" → "${entity.canonicalEn}"`,
    }));
    issues.push({
      id: randomUUID(),
      key: 'text:title',
      category: 'name',
      source: '박준우',
      reason: '박준우의 영문 이름 확인',
      resolved: true,
    });
    return { segments, issues, entities };
  }

  it('repairs stored research warnings without altering translations or other confirmation states', () => {
    const { segments, issues, entities } = researchReview();
    const stored = storeReviewMetadata(issues, entities);
    const before = structuredClone({ segments, stored });
    const review = readArticleReview(stored, segments);
    expect(review.issues).toEqual([issues[2]]);
    expect(review.entities.map((entity) => entity.source)).toEqual(['화학']);
    expect(
      review.entities[0].occurrences.map((occurrence) => occurrence.key),
    ).toEqual(['text:title', 'image:photo']);
    expect(
      entityReviewErrors(segments, review.entities, review.issues),
    ).toEqual([]);
    const edited = applyEntityChanges(segments, segments, review.entities, [
      { id: entities[0].id, textEn: 'Chemical Sciences' },
    ]);
    expect(edited.segments[1]).toEqual(segments[1]);
    expect(edited.segments[0].en).toContain(
      'Chemical Sciences links light and chemical information',
    );
    expect({ segments, stored }).toEqual(before);
    expect(
      readArticleReview(
        storeReviewMetadata(review.issues, review.entities),
        segments,
      ),
    ).toEqual(review);
  });

  it('keeps a genuine missing department translation and excludes subject-only locations', () => {
    const { segments, issues, entities } = researchReview();
    segments[2].en = 'Research team';
    entities[0].occurrences = [];
    const review = readArticleReview(
      storeReviewMetadata(issues, entities),
      segments,
    );
    expect(review.issues[0]).toMatchObject({
      id: issues[0].id,
      key: 'text:title',
      keys: ['text:title', 'image:photo'],
      resolved: false,
    });
    expect(
      entityReviewErrors(segments, review.entities, review.issues),
    ).toHaveLength(1);
  });

  it('regression 551830: retires the empty Chemistry entity while preserving the Department of Chemistry entity', () => {
    const { segments, issues, entities } = researchReview();
    entities[0].occurrences = [];
    const department: ReviewEntity = {
      id: randomUUID(),
      identity: 'org-sogang-chemistry',
      kind: 'organization',
      source: '화학과',
      canonicalEn: 'Department of Chemistry',
      confirmed: true,
      occurrences: [
        {
          key: segments[0].key,
          text: 'Department of Chemistry',
          start: segments[0].en.indexOf('Department'),
          end:
            segments[0].en.indexOf('Department') +
            'Department of Chemistry'.length,
          role: 'name',
        },
      ],
    };
    const review = readArticleReview(
      storeReviewMetadata(issues, [...entities, department]),
      segments,
    );
    expect(review.issues).toEqual([issues[2]]);
    expect(review.entities).toEqual([department]);
    expect(
      entityReviewErrors(segments, review.entities, review.issues),
    ).toEqual([]);
  });

  it('repairs legacy automatic subject warnings but retains a concrete model warning', () => {
    const segments = [
      {
        key: 'text:body',
        ko: '화학 자극과 박사학위',
        en: 'Chemical stimuli and a doctorate',
      },
    ];
    const stored = [
      {
        id: randomUUID(),
        key: 'text:body',
        reason:
          '직제기구표 공식 영문명이 번역문에 없습니다: "사학" → "History"',
        resolved: false,
      },
      {
        id: randomUUID(),
        key: 'text:body',
        reason:
          '"화학 자극"을 "Chemical stimuli"로 옮겼으나 의미를 확인해야 합니다.',
        resolved: true,
      },
    ];
    const review = readArticleReview(stored, segments);
    expect(review.issues.map((issue) => issue.id)).toEqual([stored[1].id]);
    expect(review.issues[0].resolved).toBe(true);
    expect(review.entities.map((entity) => entity.source)).toEqual([
      '화학 자극',
    ]);
  });

  function article551452() {
    const school =
      '‘영문학부’는 ‘School of English Literature’로 옮겼으나, 학부의 공식 영문 명칭을 확인해야 합니다.';
    const person =
      '‘유원호’는 ‘Wonho Yoo’로 옮겼으나, 본인이 사용하는 영문 표기를 확인해야 합니다.';
    const segments: ReviewSegment[] = [
      {
        key: 'text:title',
        ko: '영문학부 유원호 교수 저서',
        en: 'Professor Wonho Yoo of the School of English Literature’s book',
      },
      {
        key: 'image:photo1',
        ko: '▲ 영문학부 유원호 교수',
        en: 'Professor Wonho Yoo of the School of English Literature',
      },
      {
        key: 'text:body1',
        ko: '본교 영문학부 유원호 교수의 저서',
        en: 'A book by Professor Wonho Yoo of the School of English Literature',
      },
      {
        key: 'text:agency',
        ko: '한국출판문화산업진흥원이 주관한다.',
        en: 'Run by the Publication Industry Promotion Agency of Korea.',
      },
      {
        key: 'text:body2',
        ko: '유원호 교수는 연구했다.',
        en: 'Professor Wonho Yoo conducted the research.',
      },
      {
        key: 'text:body3',
        ko: '유원호 교수는 소감을 밝혔다.',
        en: 'Professor Wonho Yoo commented on the selection.',
      },
      {
        key: 'image:photo2',
        ko: '▲ 영문학부 유원호 교수의 저서',
        en: 'A book by Professor Wonho Yoo of the School of English Literature',
      },
      {
        key: 'text:body4',
        ko: '한편 유원호 교수는 선정된 바 있다.',
        en: 'Professor Wonho Yoo was also selected.',
      },
      {
        key: 'text:body5',
        ko: '당시 유원호 교수는 소감을 밝혔다.',
        en: 'Professor Wonho Yoo commented on that selection.',
      },
      {
        key: 'image:photo3',
        ko: '▲ 영문학부 유원호 교수의 저서',
        en: 'A book by Professor Wonho Yoo of the School of English Literature',
      },
    ];
    const issues: ReviewIssue[] = [
      ...segments.filter((segment) => segment.key.startsWith('text:')),
      ...segments.filter((segment) => segment.key.startsWith('image:')),
    ].flatMap((segment) => [
      ...(segment.ko.includes('영문학부')
        ? [
            {
              id: randomUUID(),
              key: segment.key,
              reason: school,
              resolved: false,
            },
          ]
        : []),
      ...(segment.ko.includes('유원호')
        ? [
            {
              id: randomUUID(),
              key: segment.key,
              reason: person,
              resolved: false,
            },
          ]
        : []),
      ...(segment.ko.includes('한국출판문화산업진흥원')
        ? [
            {
              id: randomUUID(),
              key: segment.key,
              reason:
                '‘한국출판문화산업진흥원’은 ‘Publication Industry Promotion Agency of Korea’로 옮겼으나, 기관의 공식 영문 명칭을 확인해야 합니다.',
              resolved: false,
            },
          ]
        : []),
    ]);
    return { segments, issues };
  }

  it('regression 551452: combines 15 saved curly-quoted warnings into three checks at first occurrences', () => {
    const { segments, issues } = article551452();
    const before = structuredClone(issues);
    expect(issues).toHaveLength(15);
    const review = readArticleReview(issues, segments);
    expect(review.issues).toHaveLength(3);
    for (const [source, occurrences] of [
      ['영문학부', 5],
      ['유원호', 9],
    ] as const) {
      const matching = review.issues.filter((issue) => issue.source === source);
      expect(matching).toHaveLength(1);
      expect(matching[0].key).toBe('text:title');
      const entity = review.entities.find(
        (entry) => entry.id === matching[0].entityId,
      )!;
      expect(entity.source).toBe(source);
      expect(entity.occurrences).toHaveLength(occurrences);
      expect(matching[0].keys).toEqual(
        segments
          .filter((segment) => segment.ko.includes(source))
          .map((segment) => segment.key),
      );
    }
    expect(
      review.issues.find((issue) => issue.source === '한국출판문화산업진흥원')
        ?.key,
    ).toBe('text:agency');
    expect(issues).toEqual(before);
    expect(
      readArticleReview(
        storeReviewMetadata(review.issues, review.entities),
        segments,
      ),
    ).toEqual(review);
  });

  it.each([
    ['‘', '’'],
    ['“', '”'],
    ['"', '"'],
    ["'", "'"],
    ['「', '」'],
    ['『', '』'],
  ])(
    'recognizes %s %s and anchors late warnings to the first source paragraph',
    (open, close) => {
      const segments = [
        { key: 'text:intro', ko: '학내 소식', en: 'Campus news' },
        { key: 'text:first', ko: '유원호 교수', en: 'Professor Wonho Yoo' },
        {
          key: 'text:later',
          ko: '유원호 교수의 소감',
          en: 'Professor Wonho Yoo commented.',
        },
      ];
      const review = readArticleReview(
        [
          {
            id: randomUUID(),
            key: 'text:later',
            reason: `${open}유원호${close}는 ${open}Wonho Yoo${close}로 옮겼으나 표기를 확인해야 합니다.`,
            resolved: false,
          },
        ],
        segments,
      );
      expect(review.issues).toHaveLength(1);
      expect(review.issues[0]).toMatchObject({
        key: 'text:first',
        keys: ['text:first', 'text:later'],
        source: '유원호',
      });
    },
  );

  it('normalizes stored structured metadata too, with one checkbox per entity at its first source position', () => {
    const { segments, issues } = article551452();
    const review = readArticleReview(issues, segments);
    const person = review.entities.find(
      (entity) => entity.source === '유원호',
    )!;
    const warning = review.issues.find(
      (issue) => issue.entityId === person.id,
    )!;
    const stored = storeReviewMetadata(
      [
        { ...warning, key: 'text:body5', keys: ['text:body5'] },
        {
          ...warning,
          id: randomUUID(),
          key: 'image:photo3',
          keys: ['image:photo3'],
        },
      ],
      [person],
    );
    const normalized = readArticleReview(stored, segments);
    expect(normalized.issues).toHaveLength(1);
    expect(normalized.issues[0].key).toBe('text:title');
    expect(normalized.issues[0].keys).toHaveLength(9);
  });

  it('creates one name issue for repeated warnings across title, body and caption', () => {
    const review = buildTranslationReview(result(), [], [], [], []);
    expect(review.entities).toHaveLength(1);
    expect(review.entities[0].occurrences).toHaveLength(3);
    expect(review.issues).toHaveLength(1);
    expect(review.issues[0]).toMatchObject({
      key: 'text:title',
      keys: ['text:title', 'text:body', 'image:photo'],
      resolved: false,
    });
    expect(review.issues[0].reason.split('\n')).toHaveLength(1);
    const stored = storeReviewMetadata(review.issues, review.entities);
    expect(toReviewEntities(stored)).toEqual(review.entities);
    expect(toReviewIssues(stored)).toEqual(review.issues);
  });
  it('preserves the same issue and confirmed spelling on a matching retranslation', () => {
    const first = buildTranslationReview(result(), [], [], [], []);
    first.issues[0].resolved = true;
    first.entities[0].confirmed = true;
    first.entities[0].canonicalEn = 'Hong Gil-dong';
    const next = buildTranslationReview(
      result(),
      [],
      first.issues,
      first.entities,
      [],
    );
    expect(next.entities[0].id).toBe(first.entities[0].id);
    expect(next.issues[0]).toMatchObject({
      id: first.issues[0].id,
      resolved: true,
    });
  });
  it('reopens the existing issue when retranslation conflicts with the confirmed name', () => {
    const first = buildTranslationReview(result(), [], [], [], []);
    first.issues[0].resolved = true;
    first.entities[0].confirmed = true;
    first.entities[0].canonicalEn = 'Gildong Hong';
    const next = buildTranslationReview(
      result(),
      [],
      first.issues,
      first.entities,
      [],
    );
    expect(next.issues).toHaveLength(1);
    expect(next.issues[0]).toMatchObject({
      id: first.issues[0].id,
      resolved: false,
      expected: 'Gildong Hong',
    });
  });
  it('keeps homonyms distinct when their identities differ', () => {
    const items = result().slice(0, 2);
    items[1].entities![0].entityKey = 'hong-student';
    const review = buildTranslationReview(items, [], [], [], []);
    expect(review.entities).toHaveLength(2);
    expect(review.issues).toHaveLength(2);
  });
  it('does not flag a confirmed glossary name or its intentional abbreviation', () => {
    const items = result();
    items[2].textEn = 'HG attended.';
    items[2].entities![0].translation = 'HG';
    items[2].entities![0].role = 'alias';
    const review = buildTranslationReview(
      items,
      [{ ko: '홍길동', en: 'Hong Gil-dong' }],
      [],
      [],
      [],
    );
    expect(review.issues).toHaveLength(0);
    expect(review.entities[0].canonicalEn).toBe('Hong Gil-dong');
  });
  it('groups repeated legacy name warnings and connects their locations without retranslating', () => {
    const original = [
      {
        id: '22222222-2222-4222-8222-222222222222',
        key: 'text:title',
        reason: '"홍길동"을 "Hong Gil-dong"으로 옮겼습니다. 확인 필요',
        resolved: true,
      },
      {
        id: '33333333-3333-4333-8333-333333333333',
        key: 'text:body',
        reason: '"홍길동"을 "Hong Gil-dong"으로 옮겼습니다. 확인 필요',
        resolved: false,
      },
    ];
    const segments = ['title', 'body'].map((id) => ({
      key: `text:${id}`,
      ko: '홍길동',
      en: 'Hong Gil-dong attended.',
    }));
    const review = readArticleReview(original, segments);
    expect(review.issues).toHaveLength(1);
    expect(review.issues[0]).toMatchObject({
      id: original[0].id,
      resolved: false,
      keys: ['text:title', 'text:body'],
    });
    expect(review.entities[0].occurrences).toHaveLength(2);
  });
  it('retains legacy non-name warnings and stable IDs for previously confirmed official names', () => {
    const segments = [
      { key: 'text:title', ko: '발전홍보팀', en: 'Office of Public Affairs' },
    ];
    const first = readArticleReview([], segments);
    expect(first.entities[0].id).toBe(
      readArticleReview([], segments).entities[0].id,
    );
    expect(first.entities[0].canonicalEn).toBe('Office of Public Affairs');
  });
});
