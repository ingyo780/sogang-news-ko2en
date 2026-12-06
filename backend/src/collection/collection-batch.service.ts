import {
  BadRequestException,
  ConflictException,
  HttpException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import type { OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { PrismaService } from '../prisma/prisma.service.js';
import { Prisma } from '../generated/prisma/client.js';
import type { CollectionBatch } from '../generated/prisma/client.js';
import { ArticlesService } from '../articles/articles.service.js';
import { CollectionService } from './collection.service.js';
import { SourceClient } from './source-client.service.js';
import {
  collectionRange,
  parseSourceList,
  sourceListUrl,
} from './source-list.js';
import type { KnownCategory } from '../articles/article-category.js';
import { articleCategories } from '../articles/article-category.js';
import type {
  CreateCollectionBatchDto,
  ListCollectionItemsDto,
  SelectCollectionItemsDto,
} from './dto/collection-batch.dto.js';

const activeStates = ['DISCOVERING', 'COLLECTING'] as const;
const lease = () => new Date(Date.now() + 180000);
// Retain the confirmed mode with the queued item across restarts and leases.
const textOnlyPending = 'COLLECTION_TEXT_ONLY_PENDING';
const textOnlyCandidates = [
  'COLLECTION_TEXT_ONLY_AVAILABLE',
  // Failures recorded by earlier versions used the underlying source codes.
  'SOURCE_STRUCTURE_UNSUPPORTED', 'SOURCE_URL_NOT_ALLOWED', 'SOURCE_SIZE_EXCEEDED',
  'IMAGE_DOWNLOAD_FAILED', 'IMAGE_BATCH_TIMEOUT', 'IMAGE_BATCH_SIZE_EXCEEDED', 'IMAGE_FORMAT_UNSUPPORTED',
];
const failure = (error: unknown) => {
  const body = error instanceof HttpException ? error.getResponse() : null;
  return body &&
    typeof body === 'object' &&
    'code' in body &&
    typeof body.code === 'string'
    ? {
        errorCode: body.code.slice(0, 100),
        errorMessage:
          'message' in body && typeof body.message === 'string'
            ? body.message.slice(0, 500)
            : '작업을 완료하지 못했습니다.',
      }
    : {
        errorCode: 'COLLECTION_BATCH_FAILED',
        errorMessage:
          '수집 작업을 완료하지 못했습니다. 서버·DB 연결을 확인한 뒤 다시 조회하세요.',
      };
};
@Injectable()
export class CollectionBatchService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(CollectionBatchService.name);
  private timer?: ReturnType<typeof setInterval>;
  private active: Promise<void> | null = null;
  private busy = false;
  private stopping = false;
  constructor(
    private readonly prisma: PrismaService,
    private readonly articles: ArticlesService,
    private readonly collection: CollectionService,
    private readonly source: SourceClient,
  ) {}
  onModuleInit() {
    this.timer = setInterval(() => {
      void this.tick().catch(() =>
        this.logger.error('Collection worker could not reach the database.'),
      );
    }, 1000);
    this.timer.unref();
  }
  async onModuleDestroy() {
    this.stopping = true;
    if (this.timer) clearInterval(this.timer);
    await this.active?.catch(() => undefined);
  }
  async list() {
    return this.prisma.collectionBatch.findMany({
      orderBy: { createdAt: 'desc' },
      take: 20,
      select: {
        id: true,
        startDate: true,
        endDate: true,
        categories: true,
        state: true,
        createdAt: true,
      },
    });
  }
  async create(input: CreateCollectionBatchDto) {
    collectionRange(input.startDate, input.endDate);
    const categories = [...(input.categories ?? articleCategories)].sort();
    try {
      await this.prisma.collectionBatch.create({
        data: {
          id: input.requestId,
          startDate: input.startDate,
          endDate: input.endDate,
          categories,
          autoCollect: input.autoCollect ?? false,
        },
      });
    } catch (error) {
      if (!(
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ))
        throw error;
      const old = await this.prisma.collectionBatch.findUniqueOrThrow({
        where: { id: input.requestId },
      });
      if (
        old.startDate !== input.startDate ||
        old.endDate !== input.endDate ||
        old.categories.join() !== categories.join() ||
        old.autoCollect !== (input.autoCollect ?? false)
      )
        throw new ConflictException({
          code: 'COLLECTION_REQUEST_CHANGED',
          message: '수집 요청 정보가 다릅니다. 새 조회를 시작하세요.',
        });
    }
    return this.get(input.requestId, { limit: 50 });
  }
  async get(id: string, query: ListCollectionItemsDto = { limit: 50 }) {
    const batch = await this.prisma.collectionBatch.findUnique({
      where: { id },
    });
    if (!batch)
      throw new NotFoundException({
        code: 'COLLECTION_BATCH_NOT_FOUND',
        message: '수집 작업을 찾을 수 없습니다. 최근 작업에서 다시 선택하세요.',
      });
    const [groups, rows] = await Promise.all([
      this.prisma.collectionBatchItem.groupBy({
        by: ['state'],
        where: { batchId: id },
        _count: true,
      }),
      this.prisma.collectionBatchItem.findMany({
        where: {
          batchId: id,
          ...(query.after ? { sourceId: { gt: query.after } } : {}),
        },
        orderBy: { sourceId: 'asc' },
        take: query.limit + 1,
      }),
    ]);
    const page = rows.slice(0, query.limit);
    const summaries = new Map(
      (
        await this.articles.summariesByIds(
          page.flatMap((row) => (row.articleId ? [row.articleId] : [])),
        )
      ).map((article) => [article.id, article]),
    );
    const counts = Object.fromEntries(
      groups.map((group) => [group.state, group._count]),
    );
    return {
      id: batch.id,
      startDate: batch.startDate,
      endDate: batch.endDate,
      categories: batch.categories,
      autoCollect: batch.autoCollect,
      state: batch.state,
      cancelRequested: batch.cancelRequested,
      discoveryComplete: batch.discoveryComplete,
      scannedPages: batch.scannedPages,
      createdAt: batch.createdAt.toISOString(),
      counts,
      total: groups.reduce((sum, row) => sum + row._count, 0),
      error: batch.errorCode
        ? { code: batch.errorCode, message: batch.errorMessage }
        : null,
      items: page.map((row) => ({
        ...row,
        canCollectTextOnly: row.state === 'FAILED' && !!row.publishedAt && textOnlyCandidates.includes(row.errorCode ?? ''),
        publishedAt: row.publishedAt?.toISOString() ?? null,
        article: row.articleId ? (summaries.get(row.articleId) ?? null) : null,
      })),
      nextCursor: rows.length > query.limit ? page.at(-1)!.sourceId : null,
    };
  }
  async start(id: string, input: SelectCollectionItemsDto) {
    await this.prisma.$transaction(async (tx) => {
      const changed = await tx.collectionBatch.updateMany({
        where: { id, state: 'READY' },
        data: {
          state: 'COLLECTING',
          cancelRequested: false,
          errorCode: null,
          errorMessage: null,
        },
      });
      if (!changed.count)
        throw new ConflictException({
          code: 'COLLECTION_BATCH_STATE_CHANGED',
          message:
            '대상 목록을 확인한 뒤 추출하세요. 최신 작업 상태를 조회하세요.',
        });
      if (input.sourceIds) {
        if (!input.sourceIds.length)
          throw new BadRequestException({
            code: 'COLLECTION_SELECTION_EMPTY',
            message: '추출할 기사를 선택해 주세요.',
          });
        const count = await tx.collectionBatchItem.count({
          where: {
            batchId: id,
            state: 'PENDING',
            sourceId: { in: input.sourceIds },
          },
        });
        if (count !== input.sourceIds.length)
          throw new BadRequestException({
            code: 'COLLECTION_SELECTION_INVALID',
            message: '추출 가능한 대상만 선택해 주세요.',
          });
        await tx.collectionBatchItem.updateMany({
          where: {
            batchId: id,
            state: 'PENDING',
            sourceId: { notIn: input.sourceIds },
          },
          data: { state: 'SKIPPED' },
        });
      }
    });
    return this.get(id);
  }
  async cancel(id: string) {
    await this.prisma.collectionBatch.updateMany({
      where: { id, state: { in: ['DISCOVERING', 'READY', 'COLLECTING'] } },
      data: { cancelRequested: true },
    });
    await this.prisma.collectionBatch.updateMany({
      where: { id, state: 'READY' },
      data: { state: 'CANCELLED' },
    });
    return this.get(id);
  }
  async retry(id: string, textOnly = false) {
    await this.prisma.$transaction(async (tx) => {
      const job = await tx.collectionBatch.findUnique({ where: { id } });
      if (!job || !['FAILED', 'PARTIAL', 'CANCELLED'].includes(job.state))
        throw new ConflictException({
          code: 'COLLECTION_BATCH_STATE_CHANGED',
          message: '실패하거나 중단된 작업만 재개할 수 있습니다.',
        });
      const updated = await tx.collectionBatch.updateMany({
        where: { id, state: job.state, updatedAt: job.updatedAt },
        data: {
          state: job.discoveryComplete ? 'COLLECTING' : 'DISCOVERING',
          cancelRequested: false,
          owner: null,
          leaseUntil: null,
          errorCode: null,
          errorMessage: null,
        },
      });
      if (!updated.count)
        throw new ConflictException({
          code: 'COLLECTION_BATCH_STATE_CHANGED',
          message: '작업 상태가 변경되었습니다. 다시 조회하세요.',
        });
      if (textOnly)
        await tx.collectionBatchItem.updateMany({
          where: {
            batchId: id,
            state: 'FAILED',
            publishedAt: { not: null },
            errorCode: { in: textOnlyCandidates },
          },
          data: { state: 'PENDING', errorCode: textOnlyPending, errorMessage: null },
        });
      await tx.collectionBatchItem.updateMany({
        where: {
          batchId: id,
          state: { in: ['FAILED', 'RUNNING'] },
          publishedAt: { not: null },
          OR: [
            { errorCode: null },
            { errorCode: { notIn: ['SOURCE_CATEGORY_CONFLICT', textOnlyPending] } },
          ],
        },
        data: { state: 'PENDING', errorCode: null, errorMessage: null },
      });
    });
    return this.get(id);
  }
  async tick() {
    if (this.busy || this.stopping) return;
    this.busy = true;
    try {
      const job = await this.prisma.collectionBatch.findFirst({
        where: {
          state: { in: [...activeStates] },
          OR: [{ owner: null }, { leaseUntil: { lt: new Date() } }],
        },
        orderBy: { updatedAt: 'asc' },
      });
      if (!job) return;
      const owner = randomUUID();
      const claimed = await this.prisma.collectionBatch.updateMany({
        where: { id: job.id, updatedAt: job.updatedAt, state: job.state },
        data: { owner, leaseUntil: lease() },
      });
      if (!claimed.count) return;
      this.active = this.work(job, owner);
      await this.active;
    } finally {
      this.busy = false;
      this.active = null;
    }
  }
  private async owned(tx: Prisma.TransactionClient, id: string, owner: string) {
    // Hold the job lock while committing progress, fencing an expired worker.
    const locked = await tx.collectionBatch.updateMany({
      where: { id, owner, state: { in: [...activeStates] } },
      data: { leaseUntil: lease() },
    });
    if (!locked.count) throw new Error('Collection ownership lost');
    return tx.collectionBatch.findUniqueOrThrow({ where: { id } });
  }
  private async work(job: CollectionBatch, owner: string) {
    const heartbeat = setInterval(() => {
      void this.prisma.collectionBatch
        .updateMany({
          where: { id: job.id, owner },
          data: { leaseUntil: lease() },
        })
        .catch(() => undefined);
    }, 15000);
    heartbeat.unref();
    try {
      if (job.cancelRequested) {
        await this.prisma.collectionBatch.updateMany({
          where: { id: job.id, owner },
          data: { state: 'CANCELLED' },
        });
        return;
      }
      if (job.state === 'DISCOVERING') await this.discover(job, owner);
      else await this.extract(job, owner);
    } catch (error) {
      await this.prisma.collectionBatch.updateMany({
        where: { id: job.id, owner },
        data: { state: 'FAILED', ...failure(error) },
      });
    } finally {
      clearInterval(heartbeat);
      await this.prisma.collectionBatch.updateMany({
        where: { id: job.id, owner },
        data: { owner: null, leaseUntil: null },
      });
    }
  }
  private async discover(job: CollectionBatch, owner: string) {
    const category = job.categories[job.scanCategory] as KnownCategory;
    const page = parseSourceList(
      await this.source.download(sourceListUrl(category, job.scanPage), 'list'),
      category,
      job.scanPage,
    );
    const range = collectionRange(job.startDate, job.endDate);
    const items = page.items.filter(
      (item) =>
        !item.publishedAt ||
        (Date.parse(item.publishedAt) >= range.from &&
          Date.parse(item.publishedAt) < range.until),
    );
    const existing = new Map(
      (
        await this.prisma.article.findMany({
          where: { sourceUrl: { in: items.map((item) => item.sourceUrl) } },
          select: { id: true, sourceUrl: true },
        })
      ).map((article) => [article.sourceUrl, article.id]),
    );
    const nextCategory =
      job.scanPage >= page.pages ? job.scanCategory + 1 : job.scanCategory;
    const done = nextCategory >= job.categories.length;
    await this.prisma.$transaction(async (tx) => {
      const current = await this.owned(tx, job.id, owner);
      if (items.length)
        await tx.collectionBatchItem.createMany({
          data: items.map((item) => ({
            ...item,
            batchId: job.id,
            publishedAt: item.publishedAt ? new Date(item.publishedAt) : null,
            articleId: existing.get(item.sourceUrl),
            ...(!item.publishedAt
              ? {
                  state: 'FAILED' as const,
                  errorCode: 'SOURCE_DATE_UNVERIFIABLE',
                  errorMessage:
                    '목록의 날짜를 확인할 수 없어 기간 포함 여부를 판단하지 못했습니다.',
                }
              : {}),
          })),
          skipDuplicates: true,
        });
      for (const item of items)
        await tx.collectionBatchItem.updateMany({
          where: {
            batchId: job.id,
            sourceId: item.sourceId,
            category: { not: item.category },
          },
          data: {
            state: 'FAILED',
            errorCode: 'SOURCE_CATEGORY_CONFLICT',
            errorMessage:
              '원문 여러 분류에서 같은 기사가 발견되었습니다. 분류를 확인하세요.',
          },
        });
      await tx.collectionBatch.update({
        where: { id: job.id },
        data: {
          scanCategory: nextCategory,
          scanPage: nextCategory !== job.scanCategory ? 1 : job.scanPage + 1,
          scannedPages: { increment: 1 },
          discoveryComplete: done,
          state: current.cancelRequested
            ? 'CANCELLED'
            : done
              ? current.autoCollect
                ? 'COLLECTING'
                : 'READY'
              : 'DISCOVERING',
        },
      });
    });
  }
  private async extract(job: CollectionBatch, owner: string) {
    const item = await this.prisma.$transaction(async (tx) => {
      const current = await this.owned(tx, job.id, owner);
      if (current.cancelRequested) return null;
      await tx.collectionBatchItem.updateMany({
        where: { batchId: job.id, state: 'RUNNING' },
        data: { state: 'PENDING' },
      });
      const next = await tx.collectionBatchItem.findFirst({
        where: { batchId: job.id, state: 'PENDING' },
        orderBy: { sourceId: 'asc' },
      });
      if (next)
        await tx.collectionBatchItem.update({
          where: {
            batchId_sourceId: { batchId: job.id, sourceId: next.sourceId },
          },
          data: { state: 'RUNNING' },
        });
      return next;
    });
    if (!item) {
      await this.prisma.$transaction(async (tx) => {
        const current = await this.owned(tx, job.id, owner);
        const failed = await tx.collectionBatchItem.count({
          where: { batchId: job.id, state: 'FAILED' },
        });
        await tx.collectionBatch.update({
          where: { id: job.id },
          data: {
            state: current.cancelRequested
              ? 'CANCELLED'
              : failed
                ? 'PARTIAL'
                : 'COMPLETED',
          },
        });
      });
      return;
    }
    let data: Prisma.CollectionBatchItemUpdateInput;
    let articleId = item.articleId;
    try {
      const result = await this.collection.collect(item.sourceUrl, item.errorCode === textOnlyPending);
      articleId = result.article.id;
      const range = collectionRange(job.startDate, job.endDate);
      if (
        !result.article.publishedAt ||
        Date.parse(result.article.publishedAt) < range.from ||
        Date.parse(result.article.publishedAt) >= range.until
      )
        throw new ConflictException({
          code: 'COLLECTION_DATE_CHANGED',
          message:
            '저장된 원문 게시일이 수집 기간과 다릅니다. 수집 이력에서 원문 날짜를 확인하세요.',
        });
      if (result.article.category !== item.category)
        throw new ConflictException({
          code: 'SOURCE_CATEGORY_CONFLICT',
          message:
            '목록과 기사 분류가 다릅니다. 수집 이력에서 원문 분류를 확인하세요.',
        });
      data = {
        state: result.created ? 'EXTRACTED' : 'DATABASE',
        articleId: result.article.id,
        errorCode: null,
        errorMessage: null,
      };
    } catch (error) {
      data = { state: 'FAILED', articleId, ...failure(error) };
    }
    await this.prisma.$transaction(async (tx) => {
      const current = await this.owned(tx, job.id, owner);
      await tx.collectionBatchItem.update({
        where: {
          batchId_sourceId: { batchId: job.id, sourceId: item.sourceId },
        },
        data,
      });
      if (current.cancelRequested)
        await tx.collectionBatch.update({
          where: { id: job.id },
          data: { state: 'CANCELLED' },
        });
    });
  }
}
