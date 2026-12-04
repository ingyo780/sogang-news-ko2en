import { ConfigService } from '@nestjs/config';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { PublicationFiles } from './publication-files.service.js';
import { PublicationService } from './publication.service.js';
import type { WordPressClient } from './wordpress.client.js';

function setup() {
  const article = {
    id: '11111111-1111-4111-8111-111111111111',
    sourceUrl: 'https://www.sogang.ac.kr/ko/detail/1',
    status: 'APPROVED',
    category: 'NEWS',
    updatedAt: new Date('2026-12-01T00:00:00Z'),
    publishedAt: null as Date | null,
    contentVersion: 2,
    reviewedVersion: 2 as number | null,
    reviewedAt: new Date() as Date | null,
    reviewIssues: [] as unknown[],
    contentBlocks: [
      { id: 'title', type: 'title', textKo: '제목', textEn: 'Approved title' },
    ],
    images: [],
  };
  const prisma = {
    article: {
      findUnique: vi.fn(async () => article),
      updateMany: vi.fn(async () => ({ count: 1 })),
    },
    publication: { findUnique: vi.fn(async () => null), upsert: vi.fn() },
    $transaction: vi.fn(),
  };
  prisma.$transaction.mockImplementation((callback) => callback(prisma));
  const service = new PublicationService(
    prisma as unknown as PrismaService,
    {
      baseUrl: 'http://localhost:8080',
      getCategoryId: vi.fn().mockResolvedValue(3),
    } as unknown as WordPressClient,
    { read: vi.fn() } as unknown as PublicationFiles,
    new ConfigService({ PUBLISHING_ENABLED: true }),
  );
  return { service, article, prisma };
}

describe('publication approval boundary', () => {
  it('records skipped review without changing unresolved issues or forging approval metadata', async () => {
    const { service, article, prisma } = setup();
    article.status = 'NEEDS_CONFIRMATION';
    article.publishedAt = new Date('2026-11-20');
    article.reviewedAt = null;
    article.reviewedVersion = null;
    article.reviewIssues = [
      { id: 'issue', key: 'text:title', reason: '이름 확인', resolved: false },
    ];
    prisma.publication.upsert.mockImplementation(async ({ create }) => ({
      ...create,
      state: 'QUEUED',
      phase: 'QUEUED',
      media: {},
      attempts: 0,
      postId: null,
    }));
    const result = await service.start(article.id, {
      reviewMode: 'SKIPPED',
      expectedUpdatedAt: article.updatedAt.toISOString(),
    });
    expect(result.reviewMode).toBe('SKIPPED');
    expect(prisma.publication.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({ reviewMode: 'SKIPPED' }),
      }),
    );
    expect(prisma.article.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ data: { status: 'PUBLISHING' } }),
    );
    expect(article.reviewIssues[0]).toMatchObject({ resolved: false });
    expect(article.reviewedAt).toBeNull();
  });
  it('keeps normal publication approval mandatory for the same unreviewed article', async () => {
    const { service, article } = setup();
    article.status = 'NEEDS_CONFIRMATION';
    await expect(service.start(article.id)).rejects.toMatchObject({
      response: { code: 'ARTICLE_NOT_APPROVED' },
    });
  });
  it('blocks missing source date even when review is skipped', async () => {
    const { service, article, prisma } = setup();
    article.status = 'IN_REVIEW';
    await expect(
      service.start(article.id, { reviewMode: 'SKIPPED' }),
    ).rejects.toMatchObject({
      response: { code: 'SOURCE_PUBLICATION_DATE_MISSING' },
    });
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });
  it('blocks a stale automatic publication request before creating remote resources', async () => {
    const { service, article, prisma } = setup();
    await expect(
      service.start(article.id, {
        reviewMode: 'SKIPPED',
        expectedUpdatedAt: '2020-01-01T00:00:00Z',
      }),
    ).rejects.toMatchObject({ response: { code: 'ARTICLE_CHANGED' } });
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });
  it('blocks an unclassified article before creating a remote post', async () => {
    const { service, article, prisma } = setup();
    article.publishedAt = new Date('2026-11-20');
    article.category = 'UNKNOWN';
    await expect(service.start(article.id)).rejects.toMatchObject({
      response: { code: 'ARTICLE_CATEGORY_MISSING' },
    });
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });
  it.each([null, 1])(
    'rejects missing or stale reviewed version %s before creating a publication',
    async (reviewedVersion) => {
      const { service, article, prisma } = setup();
      article.reviewedVersion = reviewedVersion;
      await expect(service.start(article.id)).rejects.toMatchObject({
        response: { code: 'ARTICLE_REVIEW_REQUIRED' },
      });
      expect(prisma.$transaction).not.toHaveBeenCalled();
    },
  );
  it('rejects an article without a recorded approval time', async () => {
    const { service, article } = setup();
    article.reviewedAt = null;
    await expect(service.start(article.id)).rejects.toMatchObject({
      response: { code: 'ARTICLE_REVIEW_REQUIRED' },
    });
  });
  it('rejects an approved article that still has an unresolved review issue', async () => {
    const { service, article, prisma } = setup();
    article.reviewIssues = [
      {
        id: '22222222-2222-4222-8222-222222222222',
        key: 'text:title',
        reason: '확인 필요',
        resolved: false,
      },
    ];
    await expect(service.start(article.id)).rejects.toMatchObject({
      response: { code: 'REVIEW_ISSUES_UNRESOLVED' },
    });
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });
});
