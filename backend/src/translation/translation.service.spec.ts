import {
  BadGatewayException,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { ArticleResponse } from '../articles/article.types.js';
import type { ArticlesService } from '../articles/articles.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { LlmClient } from './llm.client.js';
import { TranslationService } from './translation.service.js';
import {
  toReviewEntities,
  toReviewIssues,
} from '../articles/validation/review-issues.validator.js';

function setup() {
  const article: ArticleResponse = {
    id: '11111111-1111-4111-8111-111111111111',
    sourceUrl: 'https://www.sogang.ac.kr/ko/detail/551968',
    status: 'COLLECTED',
    authorName: null,
    publishedAt: null,
    publishedUrl: null,
    contentVersion: 0,
    reviewedVersion: null,
    reviewedAt: null,
    translationInstructions: null,
    reviewIssues: [],
    createdAt: '2026-12-01T00:00:00Z',
    updatedAt: '2026-12-01T00:00:00Z',
    contentBlocks: [
      { id: 'title', type: 'title', textKo: '발전홍보팀 소식', textEn: null },
      { type: 'image', imageId: 'photo' },
      {
        id: 'body',
        type: 'paragraph',
        textKo: '교무팀이 안내했다.\n두 번째 줄',
        textEn: null,
      },
    ],
    images: [
      {
        id: 'photo',
        sourceUrl: 'https://www.sogang.ac.kr/dataview/board/test.png',
        url: '/uploads/test.png',
        captionKo: '발전홍보팀 사진',
        captionEn: null,
        href: null,
      },
    ],
  };
  const prisma = {
    article: {
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      update: vi.fn().mockResolvedValue({}),
    },
    articleImage: { update: vi.fn().mockResolvedValue({}) },
    $transaction: vi.fn(),
  };
  prisma.$transaction.mockImplementation(async (callback) =>
    typeof callback === 'function' ? callback(prisma) : Promise.all(callback),
  );
  const articles = { findOne: vi.fn().mockResolvedValue(article) };
  const llm = {
    assertConfigured: vi.fn(),
    translate: vi.fn().mockResolvedValue([
      {
        id: 'title',
        textEn: 'News from the Office of Public Affairs',
        issues: [],
      },
      {
        id: 'body',
        textEn:
          'The Office of Academic Administration made an announcement.\nSecond line',
        issues: ['"두 번째 줄" 확인 필요'],
      },
      {
        id: 'image:photo',
        textEn: 'Office of Public Affairs photo',
        issues: ['"사진" 확인 필요'],
      },
    ]),
  };
  const service = new TranslationService(
    prisma as unknown as PrismaService,
    articles as unknown as ArticlesService,
    llm as unknown as LlmClient,
  );
  return { service, article, prisma, articles, llm };
}

describe('article translation lifecycle', () => {
  it('rejects an empty source without changing article state', async () => {
    const { service, article, prisma, llm } = setup();
    article.contentBlocks = [];
    article.images[0].captionKo = ' ';
    await expect(service.translateArticle(article.id)).rejects.toMatchObject({
      response: { code: 'TRANSLATION_EMPTY_SOURCE' },
    });
    expect(prisma.article.updateMany).not.toHaveBeenCalled();
    expect(llm.translate).not.toHaveBeenCalled();
  });
  it('recovers only abandoned translations and renews the lock of a live request', async () => {
    vi.useFakeTimers();
    const { service, article, prisma, llm } = setup();
    try {
      const now = new Date('2026-12-02T00:00:00Z');
      vi.setSystemTime(now);
      const pending =
        Promise.withResolvers<Awaited<ReturnType<LlmClient['translate']>>>();
      llm.translate.mockReturnValueOnce(pending.promise);
      service.onModuleInit();
      const running = service.translateArticle(article.id);
      await vi.advanceTimersByTimeAsync(30_000);
      pending.resolve([]);
      await running;
      expect(prisma.article.updateMany).toHaveBeenCalledWith({
        where: {
          status: 'TRANSLATING',
          updatedAt: { lt: new Date(now.getTime() - 300_000) },
        },
        data: { status: 'TRANSLATION_FAILED' },
      });
      expect(prisma.article.updateMany).toHaveBeenCalledWith({
        where: { id: article.id, status: 'TRANSLATING', updatedAt: now },
        data: { updatedAt: new Date(now.getTime() + 30_000) },
      });
      expect(prisma.article.updateMany).toHaveBeenLastCalledWith(
        expect.objectContaining({
          where: {
            id: article.id,
            status: 'TRANSLATING',
            updatedAt: new Date(now.getTime() + 30_000),
          },
        }),
      );
    } finally {
      service.onModuleDestroy();
      vi.useRealTimers();
    }
  });
  it('keeps a confirmed external university name out of the Sogang glossary', async () => {
    const { service, article, llm } = setup();
    const title = article.contentBlocks[0];
    const body = article.contentBlocks[2];
    if (title.type === 'image' || body.type === 'image')
      throw new Error('Expected text blocks');
    title.textKo = '서강대학교 교무팀 안내';
    body.textKo = '서울대 교무팀에서 안내했다.';
    article.reviewEntities = [
      {
        id: 'other',
        identity: 'other',
        kind: 'organization',
        source: '교무팀',
        canonicalEn: 'External Administrative Office',
        confirmed: true,
        occurrences: [
          {
            key: 'text:body',
            start: 0,
            end: 30,
            text: 'External Administrative Office',
            role: 'name',
          },
        ],
      },
    ];
    await service.translateArticle(article.id);
    expect(llm.translate.mock.calls[0][1]).toContainEqual({
      ko: '교무팀',
      en: 'Office of Academic Administration',
    });
  });
  it('passes the selected credentials through and records successful translation provenance', async () => {
    const { service, article, prisma, llm } = setup();
    const context = {
      provider: 'gemini' as const,
      model: 'gemini-4-hydrogen',
      credentialId: 'fixture',
      apiKey: 'private-fixture-key',
    };
    await service.translateArticle(article.id, {}, context);
    expect(llm.assertConfigured).toHaveBeenCalledWith({
      ...context,
      articleId: article.id,
    });
    expect(llm.translate.mock.calls[0][4]).toEqual({
      ...context,
      articleId: article.id,
    });
    const data = prisma.article.updateMany.mock.calls[1][0].data;
    expect(data).toMatchObject({
      translationProvider: 'gemini',
      translationModel: 'gemini-4-hydrogen',
      translatedAt: expect.any(Date),
    });
    expect(JSON.stringify(data)).not.toContain('private-fixture-key');
  });
  it('does not let a scientific term override a department glossary on retranslation', async () => {
    const { service, article, llm } = setup();
    article.contentBlocks = [
      {
        id: 'title',
        type: 'title',
        textKo: '화학과 교수',
        textEn: 'Department of Chemistry professor',
      },
      {
        id: 'body',
        type: 'paragraph',
        textKo: '화학 정보',
        textEn: 'chemical information',
      },
    ];
    article.images = [];
    article.reviewEntities = [
      {
        id: 'department',
        identity: 'department',
        source: '화학과',
        kind: 'organization',
        canonicalEn: 'Department of Chemistry',
        confirmed: true,
        occurrences: [],
      },
      {
        id: 'chemical',
        identity: 'chemical',
        source: '화학',
        kind: 'term',
        canonicalEn: 'chemical',
        confirmed: true,
        occurrences: [],
      },
    ];
    llm.translate.mockResolvedValueOnce([
      {
        id: 'title',
        textEn: 'Department of Chemistry professor',
        issues: [],
        entities: [
          {
            entityKey: 'department',
            kind: 'organization',
            source: '화학과',
            translation: 'Department of Chemistry',
            occurrence: 0,
            role: 'name',
            reason: '',
          },
        ],
      },
      {
        id: 'body',
        textEn: 'chemical information',
        issues: [],
        entities: [
          {
            entityKey: 'chemical',
            kind: 'term',
            source: '화학',
            translation: 'chemical',
            occurrence: 0,
            role: 'name',
            reason: '',
          },
        ],
      },
    ]);
    await service.translateArticle(article.id);
    expect(llm.translate.mock.calls[0][1]).toEqual(
      expect.arrayContaining([{ ko: '화학', en: 'Department of Chemistry' }]),
    );
    expect(llm.translate.mock.calls[0][1]).not.toContainEqual({
      ko: '화학',
      en: 'chemical',
    });
  });
  it('saves one consistent spelling across the title, body and caption using a single model request', async () => {
    const { service, article, llm, prisma } = setup();
    article.contentBlocks = [
      {
        id: 'title',
        type: 'title',
        textKo: '박준우 교수 연구팀',
        textEn: null,
      },
      {
        id: 'body',
        type: 'paragraph',
        textKo: '박준우 교수와 박준우 교수',
        textEn: null,
      },
      { type: 'image', imageId: 'photo' },
    ];
    article.images[0].captionKo = '박준우 교수';
    const entity = {
      entityKey: 'park',
      kind: 'person',
      source: '박준우',
      occurrence: 0,
      role: 'name',
      reason: '공식 영문 이름 확인',
    };
    llm.translate.mockResolvedValueOnce([
      {
        id: 'title',
        textEn: 'Professor Junwoo Park’s team',
        issues: [],
        entities: [{ ...entity, translation: 'Junwoo Park' }],
      },
      {
        id: 'body',
        textEn: 'Jun-woo Park met Jun-woo Park.',
        issues: [],
        entities: [
          { ...entity, translation: 'Jun-woo Park' },
          { ...entity, translation: 'Jun-woo Park', occurrence: 1 },
        ],
      },
      {
        id: 'image:photo',
        textEn: 'Professor Jun Woo Park',
        issues: [],
        entities: [{ ...entity, translation: 'Jun Woo Park' }],
      },
    ]);
    await service.translateArticle(article.id);
    expect(llm.translate).toHaveBeenCalledTimes(1);
    const saved = prisma.article.updateMany.mock.calls[1][0].data;
    expect(saved.contentBlocks[1].textEn).toBe('Junwoo Park met Junwoo Park.');
    expect(prisma.articleImage.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: { captionEn: 'Professor Junwoo Park' } }),
    );
    expect(toReviewIssues(saved.reviewIssues)).toHaveLength(1);
  });
  it('includes text and captions, sends matching official unit names and saves under the translation lock', async () => {
    const { service, article, llm, prisma } = setup();
    await service.translateArticle(article.id);
    const [items, glossary] = llm.translate.mock.calls[0];
    expect(items.map((item: { id: string }) => item.id)).toEqual([
      'title',
      'body',
      'image:photo',
    ]);
    expect(glossary).toEqual(
      expect.arrayContaining([
        { ko: '발전홍보팀', en: 'Office of Public Affairs' },
        { ko: '교무팀', en: 'Office of Academic Administration' },
      ]),
    );
    expect(prisma.article.updateMany.mock.calls[0][0].where.updatedAt).toEqual(
      new Date(article.updatedAt),
    );
    expect(prisma.article.updateMany.mock.calls[1][0]).toMatchObject({
      where: { status: 'TRANSLATING' },
      data: { status: 'NEEDS_CONFIRMATION' },
    });
    expect(
      prisma.article.updateMany.mock.calls[1][0].data.contentBlocks[1],
    ).toEqual(article.contentBlocks[1]);
    expect(prisma.articleImage.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: { captionEn: 'Office of Public Affairs photo' },
      }),
    );
  });
  it('saves AI-flagged issues with the paragraph or caption they belong to', async () => {
    const { service, article, prisma } = setup();
    await service.translateArticle(article.id);
    expect(
      toReviewIssues(
        prisma.article.updateMany.mock.calls[1][0].data.reviewIssues,
      ),
    ).toMatchObject([
      {
        id: expect.any(String),
        key: 'image:photo',
        reason: '"사진" 확인 필요',
        resolved: false,
      },
      {
        id: expect.any(String),
        key: 'text:body',
        reason: '"두 번째 줄" 확인 필요',
        resolved: false,
      },
    ]);
  });
  it('anchors a missing official name at its first source occurrence and retains the failing caption location', async () => {
    const { service, article, prisma, llm } = setup();
    llm.translate.mockResolvedValueOnce([
      // 대소문자·띄어쓰기만 다르면 통과
      {
        id: 'title',
        textEn: 'News from the office of  public affairs',
        issues: [],
      },
      {
        id: 'body',
        textEn: 'The Office of Academic Administration made an announcement.',
        issues: [],
      },
      // 공식 영문명 대신 다른 말로 옮김
      {
        id: 'image:photo',
        textEn: 'Public relations team photo',
        issues: ['"사진" 확인 필요'],
      },
    ]);
    await service.translateArticle(article.id);
    expect(
      toReviewIssues(
        prisma.article.updateMany.mock.calls[1][0].data.reviewIssues,
      ),
    ).toMatchObject([
      {
        id: expect.any(String),
        key: 'text:title',
        keys: ['text:title', 'image:photo'],
        reason:
          '직제기구표 공식 영문명이 번역문에 없습니다: "발전홍보팀" → "Office of Public Affairs"',
        resolved: false,
      },
      {
        id: expect.any(String),
        key: 'image:photo',
        reason: '"사진" 확인 필요',
        resolved: false,
      },
    ]);
  });
  it('restores an omitted official entity without flagging a shorter unit inside it', async () => {
    const { service, article, prisma, llm } = setup();
    article.contentBlocks = [
      {
        id: 'body',
        type: 'paragraph',
        textKo: '미디어커뮤니케이션대학원 행사',
        textEn: null,
      },
    ];
    article.images = [];
    llm.translate.mockResolvedValueOnce([
      {
        id: 'body',
        textEn: 'An event of the Graduate School of Media & Communication',
        issues: [],
      },
    ]);
    await service.translateArticle(article.id);
    const saved = prisma.article.updateMany.mock.calls[1][0].data;
    expect(saved.status).toBe('IN_REVIEW');
    expect(toReviewIssues(saved.reviewIssues)).toEqual([]);
    expect(toReviewEntities(saved.reviewIssues)).toMatchObject([
      {
        source: '미디어커뮤니케이션대학원',
        confirmed: true,
        canonicalEn: 'Graduate School of Media & Communication',
        occurrences: [
          {
            key: 'text:body',
            role: 'name',
            text: 'Graduate School of Media & Communication',
          },
        ],
      },
    ]);
  });
  it.each([false, true])(
    'checks departments separately from research subject words (missing department: %s)',
    async (missing) => {
      const { service, article, prisma, llm } = setup();
      article.contentBlocks = [
        {
          id: 'title',
          type: 'title',
          textKo: '화학과 박준우 교수 연구팀, 빛과 화학 정보를 연결',
          textEn: null,
        },
        {
          id: 'body',
          type: 'paragraph',
          textKo: '화학 자극과 물리학적 특성을 연구하고 박사학위를 받았다.',
          textEn: null,
        },
        { type: 'image', imageId: 'photo' },
      ];
      article.images[0].captionKo = '화학 자극을 감지하는 소자';
      llm.translate.mockResolvedValueOnce([
        {
          id: 'title',
          textEn: missing
            ? 'Professor Junwoo Park’s team links light and chemical information'
            : 'Professor Junwoo Park of the Department of Chemistry links light and chemical information',
          issues: [],
        },
        {
          id: 'body',
          textEn:
            'The team studied chemical stimuli and physical properties and earned a doctorate.',
          issues: [],
        },
        {
          id: 'image:photo',
          textEn: 'A device detecting chemical stimuli',
          issues: [],
        },
      ]);
      await service.translateArticle(article.id);
      expect(llm.translate.mock.calls[0][1]).toEqual([
        { ko: '화학', en: 'Chemistry' },
      ]);
      const saved = prisma.article.updateMany.mock.calls[1][0].data;
      const issues = toReviewIssues(saved.reviewIssues);
      expect(issues).toHaveLength(missing ? 1 : 0);
      if (missing)
        expect(issues[0]).toMatchObject({
          key: 'text:title',
          keys: ['text:title'],
          source: '화학',
          expected: 'Chemistry',
        });
      expect(saved.status).toBe(missing ? 'NEEDS_CONFIRMATION' : 'IN_REVIEW');
    },
  );
  it('does not call the model when the article is already translating or approved', async () => {
    const { service, article, prisma, llm } = setup();
    prisma.article.updateMany.mockResolvedValueOnce({ count: 0 });
    await expect(service.translateArticle(article.id)).rejects.toMatchObject({
      response: { code: 'ARTICLE_NOT_TRANSLATABLE' },
    });
    expect(llm.translate).not.toHaveBeenCalled();
  });
  it('passes editor guidance and records a new unapproved version', async () => {
    const { service, article, prisma, llm } = setup();
    await service.translateArticle(article.id, {
      instructions: '  Use short sentences.  ',
      expectedUpdatedAt: article.updatedAt,
    });
    expect(llm.translate.mock.calls[0][2]).toBe('Use short sentences.');
    expect(prisma.article.updateMany.mock.calls[1][0].data).toMatchObject({
      contentVersion: { increment: 1 },
      reviewedVersion: null,
      reviewedAt: null,
      translationInstructions: 'Use short sentences.',
      status: 'NEEDS_CONFIRMATION',
    });
  });
  it('rejects stale retranslation requests before changing state or calling the model', async () => {
    const { service, article, prisma, llm } = setup();
    await expect(
      service.translateArticle(article.id, {
        expectedUpdatedAt: '2020-01-01T00:00:00Z',
      }),
    ).rejects.toMatchObject({ response: { code: 'ARTICLE_CHANGED' } });
    expect(llm.translate).not.toHaveBeenCalled();
    expect(prisma.article.updateMany).not.toHaveBeenCalled();
  });
  it('retains the previous complete translation and captions after a failed retranslation', async () => {
    const { service, article, llm, prisma } = setup();
    article.status = 'IN_REVIEW';
    article.contentBlocks = article.contentBlocks.map((block) =>
      block.type === 'image' ? block : { ...block, textEn: 'Previous English' },
    );
    article.images[0].captionEn = 'Previous caption';
    llm.translate.mockRejectedValueOnce(new BadGatewayException('API failed'));
    await expect(
      service.translateArticle(article.id, { instructions: 'Try again' }),
    ).rejects.toThrow();
    expect(prisma.articleImage.update).not.toHaveBeenCalled();
    expect(prisma.article.updateMany).toHaveBeenLastCalledWith(
      expect.objectContaining({ data: { status: 'TRANSLATION_FAILED' } }),
    );
    expect(article.images[0].captionEn).toBe('Previous caption');
  });
  it('checks credentials before changing article state', async () => {
    const { service, article, llm, prisma } = setup();
    llm.assertConfigured.mockImplementation(() => {
      throw new ServiceUnavailableException('Not configured');
    });
    await expect(service.translateArticle(article.id)).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
    expect(prisma.article.updateMany).not.toHaveBeenCalled();
  });
  it('marks its own translation failed on an API failure', async () => {
    const { service, article, llm, prisma } = setup();
    llm.translate.mockRejectedValueOnce(new BadGatewayException('API failed'));
    await expect(service.translateArticle(article.id)).rejects.toBeInstanceOf(
      BadGatewayException,
    );
    expect(prisma.article.updateMany).toHaveBeenLastCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ status: 'TRANSLATING' }),
        data: { status: 'TRANSLATION_FAILED' },
      }),
    );
  });
  it('releases its translation state if saving the result fails', async () => {
    const { service, article, prisma } = setup();
    prisma.$transaction.mockRejectedValueOnce(new Error('save failed'));
    await expect(service.translateArticle(article.id)).rejects.toThrow(
      'save failed',
    );
    expect(prisma.article.updateMany).toHaveBeenLastCalledWith(
      expect.objectContaining({ data: { status: 'TRANSLATION_FAILED' } }),
    );
  });
  it('does not overwrite a changed article or save captions after losing the lock', async () => {
    const { service, article, prisma } = setup();
    prisma.article.updateMany
      .mockResolvedValueOnce({ count: 1 })
      .mockResolvedValueOnce({ count: 0 });
    await expect(service.translateArticle(article.id)).rejects.toMatchObject({
      response: { code: 'ARTICLE_TRANSLATION_CHANGED' },
    });
    expect(prisma.articleImage.update).not.toHaveBeenCalled();
  });
});
