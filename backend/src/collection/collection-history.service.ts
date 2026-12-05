import { BadRequestException, Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import { ArticlesService } from '../articles/articles.service.js';
import type { ArticleResponse } from '../articles/article.types.js';
import type { ListCollectionHistoryDto } from './dto/list-collection-history.dto.js';
import type { Prisma } from '../generated/prisma/client.js';

@Injectable()
export class CollectionHistoryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly articles: ArticlesService,
  ) {}

  async record(article: ArticleResponse, created: boolean) {
    const origin = created ? 'EXTRACTED' : 'DATABASE';
    const titleKo =
      article.contentBlocks
        .flatMap((block) => (block.type === 'title' ? [block.textKo] : []))
        .join('\n') || '제목 없는 기사';
    await this.prisma.collectionHistory.upsert({
      where: { articleId: article.id },
      create: {
        articleId: article.id,
        titleKo,
        firstCollectedAt: new Date(article.createdAt),
        lastCollectedAt: new Date(),
        origin,
      },
      update: { titleKo, lastCollectedAt: new Date(), origin },
    });
  }

  async list(query: ListCollectionHistoryDto) {
    const conditions: Prisma.CollectionHistoryWhereInput[] = [];
    if (query.category)
      conditions.push({ article: { category: query.category } });
    if (query.status?.length)
      conditions.push({ article: { status: { in: query.status } } });
    if (query.q)
      conditions.push({
        OR: [
          { titleKo: { contains: query.q, mode: 'insensitive' } },
          {
            article: { sourceUrl: { contains: query.q, mode: 'insensitive' } },
          },
        ],
      });
    if (query.after) {
      try {
        const cursor: unknown = JSON.parse(
          Buffer.from(query.after, 'base64url').toString('utf8'),
        );
        if (
          !cursor ||
          typeof cursor !== 'object' ||
          !('at' in cursor) ||
          !('id' in cursor) ||
          typeof cursor.at !== 'string' ||
          !Number.isFinite(Date.parse(cursor.at)) ||
          typeof cursor.id !== 'string' ||
          !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(cursor.id)
        )
          throw new Error('Invalid cursor');
        const at = new Date(cursor.at);
        conditions.push({
          OR: [
            { lastCollectedAt: { lt: at } },
            { lastCollectedAt: at, articleId: { lt: cursor.id } },
          ],
        });
      } catch {
        throw new BadRequestException({
          code: 'COLLECTION_HISTORY_CURSOR_INVALID',
          message: '수집 이력을 처음부터 다시 조회해 주세요.',
        });
      }
    }
    const rows = await this.prisma.collectionHistory.findMany({
      where: { AND: conditions },
      orderBy: [{ lastCollectedAt: 'desc' }, { articleId: 'desc' }],
      take: query.limit + 1,
    });
    const page = rows.slice(0, query.limit);
    const summaries = new Map(
      (
        await this.articles.summariesByIds(page.map((row) => row.articleId))
      ).map((article) => [article.id, article]),
    );
    const items = page.flatMap((row) => {
      const article = summaries.get(row.articleId);
      return article
        ? [
            {
              article,
              firstCollectedAt: row.firstCollectedAt.toISOString(),
              lastCollectedAt:
                row.origin === 'LEGACY'
                  ? null
                  : row.lastCollectedAt.toISOString(),
              collectionOrigin: row.origin.toLowerCase(),
            },
          ]
        : [];
    });
    const last = page.at(-1);
    return {
      items,
      nextCursor:
        rows.length > query.limit && last
          ? Buffer.from(
              JSON.stringify({
                at: last.lastCollectedAt.toISOString(),
                id: last.articleId,
              }),
            ).toString('base64url')
          : null,
    };
  }
}
