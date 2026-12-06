import { consistentTranslationNames } from './consistent-names.js';
import {
  organizationGlossary,
  officialOrganization,
} from './organization-names.js';
import { buildTranslationReview } from '../review/review-metadata.js';
import { entityReviewErrors, nameSpans } from '../review/entity-operations.js';
import type { TranslatedItem, TranslatedEntity } from './llm.client.js';
import type { ReviewEntity } from '../articles/article.types.js';

const mention = (
  translation: string,
  extra: Partial<TranslatedEntity> = {},
): TranslatedEntity => ({
  entityKey: 'park',
  kind: 'person',
  source: '박준우',
  translation,
  occurrence: 0,
  role: 'name',
  reason: '공식 영문 이름을 확인해 주세요.',
  ...extra,
});

describe('consistent article-wide translated names', () => {
  it('does not transfer an editor-confirmed name to another person with the same model key', () => {
    const previous: ReviewEntity[] = [
      {
        id: 'previous-person',
        identity: 'park',
        kind: 'person',
        source: '박준우',
        canonicalEn: 'Junwoo Park',
        confirmed: true,
        occurrences: [],
      },
    ];
    const textEn = 'Min-geun Choi met the team.';
    const textKo = '최민근이 팀을 만났다.';
    const result = consistentTranslationNames(
      [
        {
          id: 'title',
          textEn,
          issues: [],
          entities: [mention('Min-geun Choi', { source: '최민근' })],
        },
      ],
      [{ id: 'title', textKo }],
      [],
      previous,
    );
    expect(result[0].textEn).toBe(textEn);
    const review = buildTranslationReview(
      result,
      [],
      [],
      previous,
      [],
      [{ key: 'text:title', ko: textKo, en: textEn }],
    );
    expect(review.entities).toMatchObject([
      { source: '최민근', confirmed: false, canonicalEn: null },
    ]);
    expect(review.entities[0].id).not.toBe('previous-person');
  });
  it('keeps a repeated department label ambiguous when both universities occur in the same passage', () => {
    expect(
      officialOrganization(
        '교무팀',
        '서강대학교 교무팀과 서울대 교무팀이 만났다.',
      ),
    ).toBeUndefined();
    expect(officialOrganization('교무팀', '서강대학교 교무팀 안내')?.ko).toBe(
      '교무팀',
    );
  });
  it('standardizes title, repeated body names and caption while retaining possessives, titles and aliases', () => {
    const items: TranslatedItem[] = [
      {
        id: 'title',
        textEn: 'Professor Junwoo Park’s team',
        issues: [],
        entities: [mention('Junwoo Park')],
      },
      {
        id: 'body',
        textEn: 'Jun-woo Park met Jun-woo Park at Parkway.',
        issues: [],
        entities: [
          mention('Jun-woo Park'),
          mention('Jun-woo Park', { occurrence: 1 }),
        ],
      },
      {
        id: 'image:photo',
        textEn: 'Dr. Park with Jun Woo Park',
        issues: [],
        entities: [mention('Park', { role: 'alias' }), mention('Jun Woo Park')],
      },
    ];
    const before = structuredClone(items);
    const sources = items.map((item) => ({
      id: item.id,
      textKo: '박준우 교수와 박준우 교수',
    }));
    const result = consistentTranslationNames(items, sources, [], []);
    expect(result.map((item) => item.textEn)).toEqual([
      'Professor Junwoo Park’s team',
      'Junwoo Park met Junwoo Park at Parkway.',
      'Dr. Park with Junwoo Park',
    ]);
    expect(result[1].entities!.map((entity) => entity.occurrence)).toEqual([
      0, 1,
    ]);
    expect(result[2].entities![0]).toMatchObject({
      translation: 'Park',
      role: 'alias',
    });
    for (const item of result)
      for (const entity of item.entities!)
        expect(
          nameSpans(item.textEn, entity.translation)[entity.occurrence],
        ).toBeDefined();
    expect(items).toEqual(before);
    const segments = result.map((item) => ({
      key: item.id.startsWith('image:') ? item.id : `text:${item.id}`,
      ko: '박준우 교수와 박준우 교수',
      en: item.textEn,
    }));
    const review = buildTranslationReview(result, [], [], [], [], segments);
    expect(review.issues).toHaveLength(1);
    expect(
      entityReviewErrors(segments, review.entities, review.issues),
    ).toEqual([]);
    expect(review.entities[0].confirmed).toBe(false);
  });

  it('prefers the reviewer-confirmed spelling during retranslation', () => {
    const previous: ReviewEntity = {
      id: 'old-id',
      identity: 'park',
      source: '박준우',
      kind: 'person',
      confirmed: true,
      canonicalEn: 'Jun-Woo Park',
      occurrences: [],
    };
    const result = consistentTranslationNames(
      [
        {
          id: 'title',
          textEn: 'Junwoo Park’s team',
          issues: [],
          entities: [mention('Junwoo Park')],
        },
      ],
      [{ id: 'title', textKo: '박준우 교수' }],
      [],
      [previous],
    );
    expect(result[0].textEn).toBe('Jun-Woo Park’s team');
  });

  it('keeps distinct people with the same Korean name separate', () => {
    const result = consistentTranslationNames(
      [
        {
          id: 'body',
          textEn: 'Professor Junwoo Park met student Jun-Woo Park.',
          issues: [],
          entities: [
            mention('Junwoo Park'),
            mention('Jun-Woo Park', { entityKey: 'park-student' }),
          ],
        },
      ],
      [{ id: 'body', textKo: '박준우 교수와 박준우 학생' }],
      [],
      [],
    );
    expect(result[0].textEn).toBe(
      'Professor Junwoo Park met student Jun-Woo Park.',
    );
    expect(
      new Set(result[0].entities!.map((entity) => entity.entityKey)).size,
    ).toBe(2);
  });

  it('resolves 컴공 and department suffix variants to the supplied official name even when model keys differ', () => {
    const sources = [
      { id: 'title', textKo: '컴퓨터공학과 김영재 교수' },
      { id: 'body', textKo: '본교 컴공 김영재 교수 연구팀' },
    ];
    const glossary = organizationGlossary(sources.map((item) => item.textKo));
    expect(glossary).toEqual(
      expect.arrayContaining([
        { ko: '컴퓨터공학', en: 'Computer Science and Engineering' },
        { ko: '컴공', en: 'Computer Science and Engineering' },
      ]),
    );
    const result = consistentTranslationNames(
      [
        {
          id: 'title',
          textEn: 'The Department of Computer Engineering announced.',
          issues: [],
          entities: [
            mention('Department of Computer Engineering', {
              kind: 'organization',
              entityKey: 'department',
              source: '컴퓨터공학과',
            }),
          ],
        },
        {
          id: 'body',
          textEn: 'Professor Kim of Computer Science conducted research.',
          issues: [],
          entities: [
            mention('Computer Science', {
              kind: 'organization',
              entityKey: 'cse',
              source: '컴공',
            }),
          ],
        },
      ],
      sources,
      glossary,
      [],
    );
    expect(result.map((item) => item.textEn)).toEqual([
      'The Department of Computer Science and Engineering announced.',
      'Professor Kim of Computer Science and Engineering conducted research.',
    ]);
    const segments = result.map((item) => ({
      key: `text:${item.id}`,
      ko: sources.find((source) => source.id === item.id)!.textKo,
      en: item.textEn,
    }));
    const review = buildTranslationReview(
      result,
      glossary,
      [],
      [],
      [],
      segments,
    );
    expect(review.issues).toEqual([]);
    expect(
      entityReviewErrors(segments, review.entities, review.issues),
    ).toEqual([]);
  });

  it('does not treat ordinary research terms or vaguely similar organizations as official departments', () => {
    expect(
      officialOrganization('컴퓨터공학연구원', '컴퓨터공학연구원 연구팀'),
    ).toBeUndefined();
    expect(
      officialOrganization('화학', '화학 정보를 처리한다.'),
    ).toBeUndefined();
    expect(officialOrganization('컴공', '연세대 컴공 김 교수')).toBeUndefined();
    expect(organizationGlossary(['서울대학교 컴퓨터공학과 연구팀'])).toEqual(
      [],
    );
    expect(
      officialOrganization('컴퓨터 공학과', '서강대학교 컴퓨터 공학과 교수')
        ?.ko,
    ).toBe('컴퓨터공학');
    expect(
      organizationGlossary(['컴공 기술과 화학 정보 및 수학적 분석']),
    ).toEqual([]);
    const result = consistentTranslationNames(
      [
        {
          id: 'body',
          textEn: 'chemical information',
          issues: [],
          entities: [
            mention('chemical', {
              entityKey: 'chemical',
              kind: 'term',
              source: '화학',
              reason: '',
            }),
          ],
        },
      ],
      [{ id: 'body', textKo: '화학 정보' }],
      [{ ko: '화학', en: 'Chemistry' }],
      [],
    );
    expect(result[0].textEn).toBe('chemical information');
  });

  it('does not duplicate a confirmed Department of prefix', () => {
    const previous: ReviewEntity = {
      id: 'dept',
      identity: 'department',
      source: '컴퓨터공학과',
      kind: 'organization',
      confirmed: true,
      canonicalEn: 'Department of Computer Science and Engineering',
      occurrences: [],
    };
    const result = consistentTranslationNames(
      [
        {
          id: 'body',
          textEn: 'The Department of Computer Engineering announced.',
          issues: [],
          entities: [
            mention('Department of Computer Engineering', {
              kind: 'organization',
              source: '컴공',
              entityKey: 'department',
            }),
          ],
        },
      ],
      [{ id: 'body', textKo: '본교 컴공 교수' }],
      [{ ko: '컴퓨터공학', en: previous.canonicalEn! }],
      [previous],
    );
    expect(result[0].textEn).toBe(
      'The Department of Computer Science and Engineering announced.',
    );
  });
  it('keeps a reported English alias when the omitted full name is already in the translation', () => {
    const sources = [
      { id: 'body', textKo: '본교 컴퓨터공학과 학생들이 컴공 동문을 만났다.' },
      { id: 'image:caption', textKo: '본교 컴공 학생과 동문' },
    ];
    const textEn = 'Computer Science and Engineering students met CSE alumni.';
    const glossary = organizationGlossary(sources.map((item) => item.textKo));
    const result = consistentTranslationNames(
      [
        {
          id: 'body',
          textEn,
          issues: [],
          entities: [
            mention('CSE', {
              entityKey: 'e1',
              kind: 'organization',
              source: '컴공',
              role: 'alias',
              reason: '',
            }),
          ],
        },
        {
          id: 'image:caption',
          textEn: 'Computer Science and Engineering students and alumni',
          issues: [],
          entities: [],
        },
      ],
      sources,
      glossary,
      [],
    );
    expect(result[0].textEn).toBe(textEn);
    expect(result.flatMap((item) => item.entities)).toMatchObject([
      {
        entityKey: 'e1',
        translation: 'Computer Science and Engineering',
        role: 'name',
      },
      { entityKey: 'e1', translation: 'CSE', role: 'alias' },
      {
        entityKey: 'e1',
        translation: 'Computer Science and Engineering',
        role: 'name',
      },
    ]);
  });

  it('does not attach a repeat when an English subject word could be the department', () => {
    const sources = [
      { id: 'title', textKo: '화학과 교수 소식' },
      { id: 'body', textKo: '화학과 교수는 화학 정보를 조사했다.' },
    ];
    const result = consistentTranslationNames(
      [
        {
          id: 'title',
          textEn: 'News from the Department of Chemistry',
          issues: [],
        },
        {
          id: 'body',
          textEn: 'Chemistry information was studied by a Chemistry professor.',
          issues: [],
        },
      ],
      sources,
      organizationGlossary(sources.map((item) => item.textKo)),
      [],
    );
    expect(result[0].entities).toHaveLength(1);
    expect(result[1].entities).toEqual([]);
  });

  it('expands only the first English acronym when a known Korean department has no full English occurrence', () => {
    const result = consistentTranslationNames(
      [
        {
          id: 'body',
          textEn: 'CSE students met CSE alumni.',
          issues: [],
          entities: [
            mention('CSE', {
              entityKey: 'cse',
              kind: 'organization',
              source: '컴공',
              role: 'alias',
            }),
            mention('CSE', {
              entityKey: 'cse',
              kind: 'organization',
              source: '컴공',
              role: 'alias',
              occurrence: 1,
            }),
          ],
        },
      ],
      [{ id: 'body', textKo: '본교 컴공 학생과 컴공 동문' }],
      [{ ko: '컴퓨터공학', en: 'Computer Science and Engineering' }],
      [],
    );
    expect(result[0].textEn).toBe(
      'Computer Science and Engineering students met CSE alumni.',
    );
    expect(result[0].entities!.map((entity) => entity.role)).toEqual([
      'name',
      'alias',
    ]);
  });
  it('retains the official alias identity after saving and supports later bulk name edits', async () => {
    const { readArticleReview } = await import('../review/review-metadata.js');
    const { storeReviewMetadata } =
      await import('../articles/validation/review-issues.validator.js');
    const { applyEntityChanges } =
      await import('../review/entity-operations.js');
    const sources = [
      { id: 'title', textKo: '컴퓨터공학과 교수' },
      { id: 'body', textKo: '본교 컴공 교수' },
    ];
    const glossary = organizationGlossary(sources.map((item) => item.textKo));
    const result = consistentTranslationNames(
      sources.map((item, index) => ({
        id: item.id,
        textEn: index
          ? 'Computer Engineering announced.'
          : 'Computer Science and Engineering announced.',
        issues: [],
        entities: [
          mention(
            index ? 'Computer Engineering' : 'Computer Science and Engineering',
            {
              entityKey: 'cse',
              kind: 'organization',
              source: index ? '컴공' : '컴퓨터공학과',
              reason: '',
            },
          ),
        ],
      })),
      sources,
      glossary,
      [],
    );
    const segments = result.map((item, index) => ({
      key: `text:${item.id}`,
      ko: sources[index].textKo,
      en: item.textEn,
    }));
    const review = buildTranslationReview(
      result,
      glossary,
      [],
      [],
      [],
      segments,
    );
    expect(review.entities).toHaveLength(1);
    expect(review.entities[0].officialSource).toBe('컴퓨터공학');
    const restored = readArticleReview(
      storeReviewMetadata(review.issues, review.entities),
      segments,
    );
    expect(restored.entities).toEqual(review.entities);
    const changed = applyEntityChanges(segments, segments, restored.entities, [
      { id: restored.entities[0].id, textEn: 'CSE Department' },
    ]);
    expect(
      changed.segments.every(
        (segment) => segment.en === 'CSE Department announced.',
      ),
    ).toBe(true);
  });
});
