import {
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
import type { AutomaticPublicationItem } from '../generated/prisma/client.js';
import { ArticlesService } from '../articles/articles.service.js';
import { TranslationService } from '../translation/translation.service.js';
import { PublicationService } from './publication.service.js';
import type { CreateAutomaticPublicationDto } from './dto/create-automatic-publication.dto.js';
import type { ArticleResponse } from '../articles/article.types.js';
import {
  TranslationSettingsService,
  translationSessionId,
} from '../translation/translation-settings.service.js';
import { isCredentialError } from '../translation/translation-provider.js';

const lease = () => new Date(Date.now() + 300000);
const terminal = ['PUBLISHED', 'FAILED', 'UNKNOWN'];
const errorFields = (error: unknown) => {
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
            : '자동 게시를 완료하지 못했습니다.',
      }
    : {
        errorCode: 'AUTOMATIC_PUBLICATION_FAILED',
        errorMessage:
          '자동 게시를 완료하지 못했습니다. 기사 상태를 확인한 뒤 다시 시도하세요.',
      };
};

export function needsAutomaticTranslation(article: ArticleResponse) {
  return (
    ['COLLECTED', 'TRANSLATION_FAILED', 'REJECTED'].includes(article.status) ||
    article.contentBlocks.some(
      (block) => block.type !== 'image' && !block.textEn?.trim(),
    ) ||
    article.images.some(
      (image) => image.captionKo?.trim() && !image.captionEn?.trim(),
    )
  );
}

@Injectable()
export class AutomaticPublicationService
  implements OnModuleInit, OnModuleDestroy
{
  private readonly logger = new Logger(AutomaticPublicationService.name);
  private timer?: ReturnType<typeof setInterval>;
  private active: Promise<void> | null = null;
  private busy = false;
  private stopping = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly articles: ArticlesService,
    private readonly translation: TranslationService,
    private readonly publication: PublicationService,
    private readonly settings: TranslationSettingsService,
  ) {}

  onModuleInit() {
    this.timer = setInterval(() => {
      void this.tick().catch(() =>
        this.logger.error(
          'Automatic publication worker could not reach the database.',
        ),
      );
    }, 1000);
    this.timer.unref();
  }
  async onModuleDestroy() {
    this.stopping = true;
    if (this.timer) clearInterval(this.timer);
    await this.active?.catch(() => undefined);
  }

  async create(input: CreateAutomaticPublicationDto, token?: string) {
    const existing = await this.prisma.automaticPublicationBatch.findUnique({
      where: { id: input.requestId },
      include: { items: { orderBy: { position: 'asc' } } },
    });
    if (existing) {
      if (
        existing.items.map((item) => item.articleId).join() !==
        input.articleIds.join()
      )
        throw new ConflictException({
          code: 'AUTOMATIC_REQUEST_CHANGED',
          message: '자동 게시 요청의 기사 목록이 다릅니다.',
        });
      return this.get(existing.id);
    }
    this.publication.assertEnabled();
    const articles = await this.prisma.article.findMany({
      where: { id: { in: input.articleIds } },
      include: { images: true },
    });
    if (articles.length !== input.articleIds.length)
      throw new NotFoundException({
        code: 'ARTICLE_NOT_FOUND',
        message: '선택한 기사 중 찾을 수 없는 기사가 있습니다.',
      });
    const byId = new Map(articles.map((article) => [article.id, article]));
    const requiresTranslation = articles.some(
      (article) =>
        ['COLLECTED', 'TRANSLATION_FAILED', 'REJECTED'].includes(
          article.status,
        ) ||
        (Array.isArray(article.contentBlocks) &&
          article.contentBlocks.some(
            (block) =>
              block &&
              typeof block === 'object' &&
              'type' in block &&
              block.type !== 'image' &&
              !block.textEn,
          )) ||
        article.images?.some(
          (image) => image.captionKo?.trim() && !image.captionEn?.trim(),
        ),
    );
    const context = requiresTranslation
      ? await this.settings.resolve(
          token,
          input.translationCredentialId,
          input.translationModel,
        )
      : null;
    try {
      await this.prisma.automaticPublicationBatch.create({
        data: {
          id: input.requestId,
          sessionId: translationSessionId(token),
          credentialId: context?.credentialId,
          translationProvider: context?.provider,
          translationModel: context?.model,
          items: {
            create: input.articleIds.map((articleId, position) => ({
              articleId,
              position,
              expectedUpdatedAt: byId.get(articleId)!.updatedAt,
              contentVersion: byId.get(articleId)!.contentVersion,
            })),
          },
        },
      });
    } catch (error) {
      if (!(
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ))
        throw error;
      const retry = await this.prisma.automaticPublicationBatch.findUnique({
        where: { id: input.requestId },
        include: { items: { orderBy: { position: 'asc' } } },
      });
      if (
        retry &&
        retry.items.map((item) => item.articleId).join() ===
          input.articleIds.join()
      )
        return this.get(retry.id);
      throw new ConflictException({
        code: 'AUTOMATIC_PUBLICATION_ACTIVE',
        message:
          '이미 자동 게시가 진행 중인 기사가 있습니다. 진행 중인 작업을 확인하세요.',
      });
    }
    return this.get(input.requestId);
  }

  async get(id: string) {
    const batch = await this.prisma.automaticPublicationBatch.findUnique({
      where: { id },
      include: {
        items: {
          orderBy: { position: 'asc' },
          include: { article: { select: { publishedUrl: true } } },
        },
      },
    });
    if (!batch)
      throw new NotFoundException({
        code: 'AUTOMATIC_PUBLICATION_NOT_FOUND',
        message: '자동 게시 작업을 찾을 수 없습니다.',
      });
    const summaries = await this.articles.summariesByIds(
      batch.items.map((item) => item.articleId),
    );
    const titles = new Map(
      summaries.map((article) => [article.id, article.titleKo]),
    );
    return {
      id: batch.id,
      reviewMode: 'SKIPPED' as const,
      createdAt: batch.createdAt.toISOString(),
      translationProvider: batch.translationProvider,
      translationModel: batch.translationModel,
      waitingForCredentials: batch.items.some(
        (item) => item.state === 'WAITING_CREDENTIALS',
      ),
      completed: batch.items.every((item) => terminal.includes(item.state)),
      items: batch.items.map((item) => ({
        articleId: item.articleId,
        title: titles.get(item.articleId) ?? '기사',
        state: item.state,
        publishedUrl: item.article.publishedUrl,
        error: item.errorCode
          ? { code: item.errorCode, message: item.errorMessage }
          : null,
      })),
    };
  }

  async resume(id: string, token?: string) {
    const batch = await this.prisma.automaticPublicationBatch.findUnique({
      where: { id },
    });
    if (
      !batch ||
      !batch.sessionId ||
      batch.sessionId !== translationSessionId(token)
    )
      throw new NotFoundException({
        code: 'AUTOMATIC_PUBLICATION_NOT_FOUND',
        message: '이 브라우저에서 시작한 자동 게시 작업을 찾을 수 없습니다.',
      });
    const context = await this.settings.resolve(token);
    await this.prisma.$transaction(async (tx) => {
      // Existing RUNNING/PUBLISHING items keep their original context. Resume
      // only after credential failure has paused the batch's translation queue.
      const active = await tx.automaticPublicationItem.count({
        where: { batchId: id, state: 'RUNNING' },
      });
      if (active)
        throw new ConflictException({
          code: 'AUTOMATIC_PUBLICATION_ACTIVE',
          message: '처리 중인 기사가 끝난 뒤 다시 시도해 주세요.',
        });
      const waiting = await tx.automaticPublicationItem.count({
        where: { batchId: id, state: 'WAITING_CREDENTIALS' },
      });
      if (!waiting)
        throw new ConflictException({
          code: 'AUTOMATIC_PUBLICATION_NOT_WAITING',
          message:
            'API 재연결을 기다리는 항목이 없습니다. 최신 작업 상태를 확인해 주세요.',
        });
      await tx.automaticPublicationBatch.update({
        where: { id },
        data: {
          credentialId: context.credentialId,
          translationProvider: context.provider,
          translationModel: context.model,
        },
      });
      await tx.automaticPublicationItem.updateMany({
        where: { batchId: id, state: 'WAITING_CREDENTIALS' },
        data: { state: 'QUEUED', errorCode: null, errorMessage: null },
      });
    });
    return this.get(id);
  }

  async tick() {
    if (this.busy || this.stopping) return;
    try {
      this.publication.assertEnabled();
    } catch {
      return;
    }
    this.busy = true;
    try {
      const publishing = await this.prisma.automaticPublicationItem.findMany({
        where: { state: 'PUBLISHING' },
        take: 100,
      });
      for (const item of publishing) {
        const published = await this.prisma.publication.findUnique({
          where: { articleId: item.articleId },
        });
        if (published && terminal.includes(published.state))
          await this.prisma.automaticPublicationItem.updateMany({
            where: { id: item.id, state: 'PUBLISHING' },
            data: {
              state: published.state,
              errorCode: published.errorCode,
              errorMessage: published.errorMessage,
            },
          });
      }
      const expired = await this.prisma.automaticPublicationItem.findMany({
        where: { state: 'RUNNING', leaseUntil: { lt: new Date() } },
      });
      for (const item of expired) {
        const published = await this.prisma.publication.findUnique({
          where: { articleId: item.articleId },
        });
        // A publication already created is resumed through its existing job,
        // never by issuing a second translation or WordPress creation request.
        await this.prisma.$transaction(async (tx) => {
          const changed = await tx.automaticPublicationItem.updateMany({
            where: {
              id: item.id,
              state: 'RUNNING',
              leaseUntil: { lt: new Date() },
            },
            data: published
              ? {
                  state: terminal.includes(published.state)
                    ? published.state
                    : 'PUBLISHING',
                  owner: null,
                  leaseUntil: null,
                  errorCode: published.errorCode,
                  errorMessage: published.errorMessage,
                }
              : {
                  state: 'FAILED',
                  owner: null,
                  leaseUntil: null,
                  errorCode: 'AUTOMATIC_PUBLICATION_INTERRUPTED',
                  errorMessage:
                    '자동 번역이 중단되었습니다. 기사 상태를 확인한 뒤 다시 실행하세요.',
                },
          });
          if (changed.count && !published)
            await tx.article.updateMany({
              where: {
                id: item.articleId,
                status: 'TRANSLATING',
                contentVersion: item.contentVersion,
                updatedAt: {
                  gt: item.expectedUpdatedAt,
                  lt: new Date(Date.now() - 300000),
                },
              },
              data: { status: 'TRANSLATION_FAILED' },
            });
        });
      }
      const item = await this.prisma.automaticPublicationItem.findFirst({
        where: { state: 'QUEUED' },
        orderBy: [{ createdAt: 'asc' }, { position: 'asc' }],
      });
      if (!item || this.stopping) return;
      const owner = randomUUID();
      const claimed = await this.prisma.automaticPublicationItem.updateMany({
        where: { id: item.id, state: 'QUEUED' },
        data: { state: 'RUNNING', owner, leaseUntil: lease() },
      });
      if (!claimed.count) return;
      this.active = this.work(item, owner);
      await this.active;
    } finally {
      this.busy = false;
      this.active = null;
    }
  }

  private async work(item: AutomaticPublicationItem, owner: string) {
    const heartbeat = setInterval(() => {
      void this.prisma.automaticPublicationItem
        .updateMany({
          where: { id: item.id, state: 'RUNNING', owner },
          data: { leaseUntil: lease() },
        })
        .catch(() => undefined);
    }, 15000);
    heartbeat.unref();
    try {
      let article = await this.articles.findOne(item.articleId);
      if (Date.parse(article.updatedAt) !== item.expectedUpdatedAt.getTime())
        throw new ConflictException({
          code: 'ARTICLE_CHANGED',
          message:
            '자동 게시 대기 중 기사 내용이 변경되었습니다. 최신 내용을 확인한 뒤 다시 선택하세요.',
        });
      if (
        ![
          'PUBLISHING',
          'PUBLISHED',
          'UPLOAD_UNKNOWN',
          'UPLOAD_FAILED',
        ].includes(article.status) &&
        needsAutomaticTranslation(article)
      ) {
        const batch = await this.prisma.automaticPublicationBatch.findUnique({
          where: { id: item.batchId },
        });
        const context = await this.settings.forJob(
          batch?.credentialId ?? null,
          batch?.translationModel ?? null,
        );
        article = await this.translation.translateArticle(
          article.id,
          {
            expectedUpdatedAt: article.updatedAt,
          },
          context,
        );
      }
      const owned = await this.prisma.automaticPublicationItem.updateMany({
        where: { id: item.id, owner, state: 'RUNNING' },
        data: { leaseUntil: lease() },
      });
      if (!owned.count) return;
      const result = await this.publication.start(article.id, {
        reviewMode: 'SKIPPED',
        expectedUpdatedAt: article.updatedAt,
      });
      await this.prisma.automaticPublicationItem.updateMany({
        where: { id: item.id, owner, state: 'RUNNING' },
        data: {
          state: result.state === 'PUBLISHED' ? 'PUBLISHED' : 'PUBLISHING',
          owner: null,
          leaseUntil: null,
        },
      });
    } catch (error) {
      const fields = errorFields(error);
      if (isCredentialError(error)) {
        const latest = await this.articles.findOne(item.articleId);
        await this.prisma.$transaction(async (tx) => {
          const changed = await tx.automaticPublicationItem.updateMany({
            where: { id: item.id, owner, state: 'RUNNING' },
            data: {
              state: 'WAITING_CREDENTIALS',
              owner: null,
              leaseUntil: null,
              ...(latest.contentVersion === item.contentVersion
                ? { expectedUpdatedAt: new Date(latest.updatedAt) }
                : {}),
              ...fields,
            },
          });
          if (changed.count)
            await tx.automaticPublicationItem.updateMany({
              where: { batchId: item.batchId, state: 'QUEUED' },
              data: { state: 'WAITING_CREDENTIALS', ...fields },
            });
        });
        return;
      }
      await this.prisma.automaticPublicationItem.updateMany({
        where: { id: item.id, owner, state: 'RUNNING' },
        data: {
          state:
            fields.errorCode === 'PUBLICATION_RESULT_UNKNOWN'
              ? 'UNKNOWN'
              : 'FAILED',
          owner: null,
          leaseUntil: null,
          ...fields,
        },
      });
    } finally {
      clearInterval(heartbeat);
    }
  }
}
