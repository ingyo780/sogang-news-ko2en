import { CollectionHistoryService } from './collection-history.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { ArticlesService } from '../articles/articles.service.js';
import type { ArticleResponse } from '../articles/article.types.js';
import { ListCollectionHistoryDto } from './dto/list-collection-history.dto.js';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';

function setup() {
  const prisma = {
    collectionHistory: {
      upsert: vi.fn(),
      findMany: vi.fn().mockResolvedValue([]),
    },
  };
  const articles = { summariesByIds: vi.fn().mockResolvedValue([]) };
  const service = new CollectionHistoryService(
    prisma as unknown as PrismaService,
    articles as unknown as ArticlesService,
  );
  return { service, prisma, articles };
}
describe('collection history', () => {
  it('records repeated retrievals on the same article without changing article content or review versions', async () => {
    const { service, prisma } = setup();
    const article = {
      id: '11111111-1111-4111-8111-111111111111',
      createdAt: '2026-11-01T00:00:00Z',
      contentBlocks: [{ type: 'title', textKo: '원문 제목' }],
    } as ArticleResponse;
    await service.record(article, true);
    await service.record(article, false);
    expect(prisma.collectionHistory.upsert.mock.calls[0][0]).toMatchObject({
      where: { articleId: article.id },
      create: {
        origin: 'EXTRACTED',
        firstCollectedAt: new Date(article.createdAt),
      },
    });
    expect(prisma.collectionHistory.upsert.mock.calls[1][0]).toMatchObject({
      where: { articleId: article.id },
      update: { origin: 'DATABASE', titleKo: '원문 제목' },
    });
  });
  it('uses recent collection order, stable keyset pagination and current article summaries', async () => {
    const { service, prisma, articles } = setup();
    const at = new Date('2026-12-01T00:00:00Z');
    const id = '11111111-1111-4111-8111-111111111111';
    prisma.collectionHistory.findMany.mockResolvedValue([
      {
        articleId: id,
        firstCollectedAt: at,
        lastCollectedAt: at,
        origin: 'LEGACY',
      },
      {
        articleId: 'other',
        firstCollectedAt: at,
        lastCollectedAt: at,
        origin: 'EXTRACTED',
      },
    ]);
    articles.summariesByIds.mockResolvedValue([
      { id, status: 'APPROVED', titleKo: '현재 제목' },
    ]);
    const result = await service.list(
      Object.assign(new ListCollectionHistoryDto(), {
        limit: 1,
        q: '제목',
        status: ['APPROVED', 'PUBLISHED'],
      }),
    );
    expect(prisma.collectionHistory.findMany.mock.calls[0][0]).toMatchObject({
      where: {
        AND: expect.arrayContaining([
          { article: { status: { in: ['APPROVED', 'PUBLISHED'] } } },
        ]) as unknown,
      },
    });
    expect(result.items[0]).toMatchObject({
      article: { status: 'APPROVED' },
      collectionOrigin: 'legacy',
      lastCollectedAt: null,
    });
    expect(result.nextCursor).toBeTruthy();
    await service.list(
      Object.assign(new ListCollectionHistoryDto(), {
        after: result.nextCursor,
      }),
    );
    expect(prisma.collectionHistory.findMany.mock.calls[1][0]).toMatchObject({
      where: {
        AND: [
          {
            OR: [
              { lastCollectedAt: { lt: at } },
              { lastCollectedAt: at, articleId: { lt: id } },
            ],
          },
        ],
      },
      orderBy: [{ lastCollectedAt: 'desc' }, { articleId: 'desc' }],
    });
  });
  it.each([
    ['APPROVED', ['APPROVED']],
    [
      'IN_REVIEW, NEEDS_CONFIRMATION,REJECTED',
      ['IN_REVIEW', 'NEEDS_CONFIRMATION', 'REJECTED'],
    ],
  ])(
    'accepts one or several comma-separated statuses %j',
    async (status, expected) => {
      const value = plainToInstance(ListCollectionHistoryDto, { status });
      expect(await validate(value)).toHaveLength(0);
      expect(value.status).toEqual(expected);
    },
  );
  it.each(['', 'APPROVED,NOPE', ','])(
    'rejects unknown or empty status filters %j',
    async (status) => {
      const value = plainToInstance(ListCollectionHistoryDto, { status });
      expect(await validate(value)).not.toHaveLength(0);
    },
  );
  it('rejects malformed history cursors before querying', async () => {
    const { service, prisma } = setup();
    await expect(
      service.list(
        Object.assign(new ListCollectionHistoryDto(), { after: 'invalid' }),
      ),
    ).rejects.toMatchObject({
      response: { code: 'COLLECTION_HISTORY_CURSOR_INVALID' },
    });
    expect(prisma.collectionHistory.findMany).not.toHaveBeenCalled();
  });
});
