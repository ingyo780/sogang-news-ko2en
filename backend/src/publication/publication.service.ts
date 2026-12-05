import type { Actor } from '../auth/auth.http.js';
import { recordActivity } from '../auth/audit.js';
import {
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHash, randomUUID } from 'node:crypto';
import type { Publication, Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { toReviewIssues } from '../articles/validation/review-issues.validator.js';
import {
  publicationSnapshot,
  renderPublication,
  publicationExcerpt,
  escapeHtml,
  sourcePublicationDate,
  publicationCategory,
} from './publication-content.js';
import { PublicationFiles } from './publication-files.service.js';
import { WordPressClient, WordPressError } from './wordpress.client.js';
import type {
  MediaMap,
  PublicationResponse,
  PublicationSnapshot,
  WordPressPost,
} from './publication.types.js';

const asJson = (value: unknown) => value as Prisma.InputJsonValue;
const snapshotOf = (job: Publication) =>
  job.snapshot as unknown as PublicationSnapshot;
const mediaOf = (job: Publication) => job.media as unknown as MediaMap;
const lease = () => new Date(Date.now() + 90000);

function result(job: Publication): PublicationResponse {
  return {
    articleId: job.articleId,
    state: job.state,
    reviewMode: job.reviewMode,
    phase: job.phase,
    attempts: job.attempts,
    uploadedImages: Object.keys(mediaOf(job)).length,
    totalImages: snapshotOf(job).images.length,
    postId: job.postId,
    publishedUrl: job.publishedUrl,
    publishedAt: job.publishedAt?.toISOString() ?? null,
    completedAt: job.completedAt?.toISOString() ?? null,
    error: job.errorCode
      ? {
          code: job.errorCode,
          message: job.errorMessage ?? '게시 결과를 확인해 주세요.',
        }
      : null,
  };
}

@Injectable()
export class PublicationService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(PublicationService.name);
  private readonly enabled: boolean;
  private timer?: ReturnType<typeof setInterval>;
  private active: Promise<void> | null = null;
  private busy = false;
  private stopping = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly wordpress: WordPressClient,
    private readonly files: PublicationFiles,
    config: ConfigService,
  ) {
    this.enabled = config.getOrThrow<boolean>('PUBLISHING_ENABLED');
  }

  onModuleInit() {
    if (!this.enabled) return;
    this.timer = setInterval(() => {
      void this.tick().catch(() =>
        this.logger.error('Publication worker could not reach the database.'),
      );
    }, 1000);
    this.timer.unref();
  }

  async onModuleDestroy() {
    this.stopping = true;
    if (this.timer) clearInterval(this.timer);
    await this.active?.catch(() => undefined);
  }

  private requireEnabled() {
    if (!this.enabled)
      throw new ServiceUnavailableException({
        code: 'PUBLISHING_DISABLED',
        message: '게시 기능이 비활성화되어 있습니다.',
      });
  }

  assertEnabled() {
    this.requireEnabled();
  }

  async get(articleId: string) {
    const job = await this.prisma.publication.findUnique({
      where: { articleId },
    });
    if (!job)
      throw new NotFoundException({
        code: 'PUBLICATION_NOT_FOUND',
        message: '게시 작업이 없습니다.',
      });
    return result(job);
  }

  async start(
    articleId: string,
    options: {
      reviewMode?: 'MANUAL' | 'SKIPPED';
      actor?: Actor;
      expectedUpdatedAt?: string;
    } = {},
  ) {
    this.requireEnabled();
    const previous = await this.prisma.publication.findUnique({
      where: { articleId },
    });
    if (previous) {
      this.checkTarget(previous);
      if (['QUEUED', 'RUNNING', 'PUBLISHED'].includes(previous.state))
        return result(previous);
      if (previous.state === 'UNKNOWN')
        throw new ConflictException({
          code: 'PUBLICATION_RESULT_UNKNOWN',
          message:
            '이전 게시 결과가 불명확합니다. 결과 확인 API를 먼저 호출해 주세요.',
        });
    }
    const article = await this.prisma.article.findUnique({
      where: { id: articleId },
      include: { images: { orderBy: { position: 'asc' } } },
    });
    if (!article)
      throw new NotFoundException({
        code: 'ARTICLE_NOT_FOUND',
        message: '기사를 찾을 수 없습니다.',
      });
    if (
      options.expectedUpdatedAt &&
      article.updatedAt.getTime() !== Date.parse(options.expectedUpdatedAt)
    )
      throw new ConflictException({
        code: 'ARTICLE_CHANGED',
        message:
          '자동 게시 준비 중 기사 내용이 변경되었습니다. 최신 내용을 확인하세요.',
      });
    const reviewMode = previous?.reviewMode ?? options.reviewMode ?? 'MANUAL';
    const skipReview = reviewMode === 'SKIPPED';
    if (
      article.status !== 'APPROVED' &&
      !(
        skipReview &&
        ['IN_REVIEW', 'NEEDS_CONFIRMATION'].includes(article.status)
      ) &&
      !(previous?.state === 'FAILED' && article.status === 'UPLOAD_FAILED')
    ) {
      throw new ConflictException({
        code: 'ARTICLE_NOT_APPROVED',
        message: '검토·승인이 완료된 기사만 게시할 수 있습니다.',
      });
    }
    // 승인할 때도 막지만, 게시 요청에서도 확인 필요 항목이 남았는지 한 번 더 본다
    if (
      !skipReview &&
      toReviewIssues(article.reviewIssues).some((issue) => !issue.resolved)
    )
      throw new ConflictException({
        code: 'REVIEW_ISSUES_UNRESOLVED',
        message: '확인 필요 항목을 모두 확인한 뒤 게시해 주세요.',
      });
    const snapshot = publicationSnapshot(article);
    if (
      !skipReview &&
      (!article.reviewedAt ||
        article.reviewedVersion !== article.contentVersion)
    ) {
      throw new ConflictException({
        code: 'ARTICLE_REVIEW_REQUIRED',
        message: '현재 번역에 대한 검증을 완료해 주세요.',
      });
    }
    sourcePublicationDate(snapshot);
    if (!snapshot.category)
      throw new ConflictException({
        code: 'ARTICLE_CATEGORY_MISSING',
        message: '원문 기사 분류를 확인한 뒤 게시해 주세요.',
      });
    snapshot.wordpressCategoryId = await this.wordpress.getCategoryId(
      snapshot.category,
    );
    const hash = createHash('sha256')
      .update(JSON.stringify(snapshot))
      .digest('hex');
    const replaceUnusedSnapshot =
      previous?.state === 'FAILED' &&
      previous.phase === 'QUEUED' &&
      !previous.postId &&
      !previous.pendingImageId &&
      !Object.keys(mediaOf(previous)).length;
    if (previous && previous.snapshotHash !== hash && !replaceUnusedSnapshot)
      throw new ConflictException({
        code: 'PUBLICATION_CONTENT_CHANGED',
        message:
          '게시 시도 후 기사 내용이 변경되었습니다. 기존 WordPress 초안과 이미지를 확인해 주세요.',
      });
    // Validate every local image before creating any remote resources.
    for (const image of snapshot.images)
      await this.files.read(articleId, image);
    const job = await this.prisma.$transaction(async (tx) => {
      const claimed = await tx.article.updateMany({
        where: {
          id: articleId,
          updatedAt: article.updatedAt,
          status: article.status,
        },
        data: { status: 'PUBLISHING' },
      });
      if (!claimed.count) {
        const existing = await tx.publication.findUnique({
          where: { articleId },
        });
        if (existing) return existing;
        throw new ConflictException({
          code: 'ARTICLE_CHANGED',
          message: '기사 상태가 변경되었습니다. 다시 확인해 주세요.',
        });
      }
      await recordActivity(
        tx,
        options.actor,
        'PUBLICATION_REQUESTED',
        articleId,
        { reviewMode, snapshotHash: hash },
      );
      return tx.publication.upsert({
        where: { articleId },
        create: {
          articleId,
          targetUrl: this.wordpress.baseUrl,
          snapshot: asJson(snapshot),
          snapshotHash: hash,
          reviewMode,
        },
        update: {
          ...(replaceUnusedSnapshot
            ? { snapshot: asJson(snapshot), snapshotHash: hash }
            : {}),
          state: 'QUEUED',
          errorCode: null,
          errorMessage: null,
          owner: null,
          leaseUntil: null,
        },
      });
    });
    return result(job);
  }

  private checkTarget(job: Publication) {
    if (job.targetUrl !== this.wordpress.baseUrl)
      throw new ConflictException({
        code: 'PUBLICATION_TARGET_CHANGED',
        message: '이 기사의 게시 대상 WordPress 주소가 변경되었습니다.',
      });
  }

  private async checkpoint(
    articleId: string,
    owner: string,
    data: Prisma.PublicationUpdateManyMutationInput,
  ) {
    const updated = await this.prisma.publication.updateMany({
      where: { articleId, owner, state: 'RUNNING' },
      data,
    });
    if (!updated.count)
      throw new WordPressError(
        'PUBLICATION_OWNERSHIP_LOST',
        '게시 작업의 실행 권한이 만료되었습니다.',
      );
  }

  private async finish(
    articleId: string,
    owner: string,
    post: WordPressPost,
    expectedDate: string,
    expectedCategory: number,
  ) {
    const remoteDate = post.date_gmt
      ? new Date(
          /(?:Z|[+-]\d\d:\d\d)$/.test(post.date_gmt)
            ? post.date_gmt
            : `${post.date_gmt}Z`,
        )
      : new Date(NaN);
    if (
      !Number.isFinite(remoteDate.getTime()) ||
      Math.floor(remoteDate.getTime() / 1000) !==
        Math.floor(Date.parse(expectedDate) / 1000)
    )
      throw new WordPressError(
        'WORDPRESS_DATE_MISMATCH',
        'WordPress 게시일이 원문 게시일과 일치하는지 확인하지 못했습니다. 게시 결과 확인을 사용해 주세요.',
        true,
      );
    if (!post.categories?.includes(expectedCategory))
      throw new WordPressError(
        'WORDPRESS_CATEGORY_MISMATCH',
        'WordPress 글의 분류를 확인하지 못했습니다. 기존 글의 분류를 확인한 뒤 게시 결과 확인을 사용하세요.',
        true,
      );
    await this.prisma.$transaction(async (tx) => {
      const updated = await tx.publication.updateMany({
        where: { articleId, owner, state: 'RUNNING' },
        data: {
          state: 'PUBLISHED',
          phase: 'COMPLETE',
          postId: post.id,
          publishedUrl: post.link,
          publishedAt: remoteDate,
          completedAt: new Date(),
          errorCode: null,
          errorMessage: null,
          owner: null,
          leaseUntil: null,
          pendingImageId: null,
        },
      });
      if (!updated.count) return;
      await tx.article.updateMany({
        where: { id: articleId, status: 'PUBLISHING' },
        data: { status: 'PUBLISHED', publishedUrl: post.link },
      });
    });
  }

  private async fail(
    articleId: string,
    owner: string,
    uncertain: boolean,
    code: string,
    message: string,
    onlyIfExpired = false,
  ) {
    await this.prisma.$transaction(async (tx) => {
      const updated = await tx.publication.updateMany({
        where: {
          articleId,
          owner,
          state: 'RUNNING',
          ...(onlyIfExpired ? { leaseUntil: { lt: new Date() } } : {}),
        },
        data: {
          state: uncertain ? 'UNKNOWN' : 'FAILED',
          errorCode: code,
          errorMessage: message,
          owner: null,
          leaseUntil: null,
        },
      });
      if (!updated.count) return;
      await tx.article.updateMany({
        where: { id: articleId, status: 'PUBLISHING' },
        data: { status: uncertain ? 'UPLOAD_UNKNOWN' : 'UPLOAD_FAILED' },
      });
    });
  }

  // Database claim + lease also prevents duplicate processing by a second backend process.
  async tick() {
    if (!this.enabled || this.busy || this.stopping) return;
    this.busy = true;
    try {
      const expired = await this.prisma.publication.findMany({
        where: {
          state: 'RUNNING',
          leaseUntil: { lt: new Date() },
          targetUrl: this.wordpress.baseUrl,
        },
        take: 10,
      });
      for (const job of expired) {
        if (!job.owner) continue;
        await this.fail(
          job.articleId,
          job.owner,
          true,
          'PUBLICATION_INTERRUPTED',
          '게시 작업이 중단되었습니다. WordPress 결과를 확인해 주세요.',
          true,
        );
      }
      const job = await this.prisma.publication.findFirst({
        where: { state: 'QUEUED', targetUrl: this.wordpress.baseUrl },
        orderBy: { createdAt: 'asc' },
      });
      if (!job || this.stopping) return;
      const owner = randomUUID();
      const claimed = await this.prisma.publication.updateMany({
        where: { articleId: job.articleId, state: 'QUEUED' },
        data: {
          state: 'RUNNING',
          owner,
          leaseUntil: lease(),
          attempts: { increment: 1 },
        },
      });
      if (!claimed.count) return;
      this.active = this.process(job, owner);
      await this.active;
    } finally {
      this.active = null;
      this.busy = false;
    }
  }

  private async process(job: Publication, owner: string) {
    const snapshot = snapshotOf(job);
    const media = mediaOf(job);
    let postId = job.postId;
    let mutationInProgress = false;
    const heartbeat = setInterval(() => {
      void this.checkpoint(job.articleId, owner, { leaseUntil: lease() }).catch(
        () => undefined,
      );
    }, 15000);
    heartbeat.unref();
    try {
      const expectedDate = sourcePublicationDate(snapshot);
      const expectedCategory = publicationCategory(snapshot);
      if (!postId) {
        await this.checkpoint(job.articleId, owner, {
          phase: 'DRAFT',
          leaseUntil: lease(),
        });
        mutationInProgress = true;
        const draft = await this.wordpress.createDraft(
          job.articleId,
          snapshot.title,
        );
        postId = draft.id;
        await this.checkpoint(job.articleId, owner, { postId });
        mutationInProgress = false;
      }
      for (const image of snapshot.images) {
        if (media[image.id]) continue;
        const file = await this.files.read(job.articleId, image);
        await this.checkpoint(job.articleId, owner, {
          phase: 'MEDIA',
          pendingImageId: image.id,
          leaseUntil: lease(),
        });
        mutationInProgress = true;
        media[image.id] = await this.wordpress.uploadImage(
          job.articleId,
          postId,
          image,
          file,
        );
        await this.checkpoint(job.articleId, owner, {
          media: asJson(media),
          pendingImageId: null,
        });
        mutationInProgress = false;
      }
      const content = renderPublication(snapshot, media);
      await this.checkpoint(job.articleId, owner, {
        phase: 'CONTENT',
        leaseUntil: lease(),
      });
      mutationInProgress = true;
      const firstImage = snapshot.blocks.find(
        (block) => block.type === 'image',
      );
      await this.wordpress.updatePost(postId, {
        title: escapeHtml(snapshot.title),
        content,
        excerpt: publicationExcerpt(snapshot),
        status: 'draft',
        featured_media:
          firstImage?.type === 'image' ? media[firstImage.imageId].id : 0,
        categories: [expectedCategory],
      });
      await this.checkpoint(job.articleId, owner, {
        phase: 'PUBLISH',
        leaseUntil: lease(),
      });
      const published = await this.wordpress.updatePost(postId, {
        status: 'publish',
        date_gmt: expectedDate.replace(/\.\d{3}Z$/, ''),
      });
      if (published.status !== 'publish')
        throw new WordPressError(
          'WORDPRESS_PUBLISH_UNCONFIRMED',
          'WordPress 공개 상태를 확인할 수 없습니다.',
          true,
        );
      await this.finish(
        job.articleId,
        owner,
        published,
        expectedDate,
        expectedCategory,
      );
      mutationInProgress = false;
    } catch (error) {
      if (
        error instanceof WordPressError &&
        error.code === 'PUBLICATION_OWNERSHIP_LOST'
      )
        return;
      const uncertain =
        error instanceof WordPressError ? error.uncertain : mutationInProgress;
      const dateError =
        error instanceof ConflictException
          ? (error.getResponse() as { code?: string; message?: string })
          : null;
      const details =
        error instanceof WordPressError
          ? { code: error.code, message: error.message }
          : dateError?.code
            ? {
                code: dateError.code,
                message: dateError.message ?? '원문 게시일을 확인해 주세요.',
              }
            : {
                code: 'PUBLICATION_FAILED',
                message:
                  '게시 작업을 완료하지 못했습니다. 이미지 파일과 서버 상태를 확인해 주세요.',
              };
      await this.fail(
        job.articleId,
        owner,
        uncertain,
        details.code,
        details.message,
      );
    } finally {
      clearInterval(heartbeat);
    }
  }

  async reconcile(articleId: string) {
    this.requireEnabled();
    const job = await this.prisma.publication.findUnique({
      where: { articleId },
    });
    if (!job)
      throw new NotFoundException({
        code: 'PUBLICATION_NOT_FOUND',
        message: '게시 작업이 없습니다.',
      });
    this.checkTarget(job);
    if (job.state !== 'UNKNOWN') return result(job);
    const owner = randomUUID();
    const claimed = await this.prisma.$transaction(async (tx) => {
      const update = await tx.publication.updateMany({
        where: { articleId, state: 'UNKNOWN' },
        data: { state: 'RUNNING', owner, leaseUntil: lease() },
      });
      if (update.count)
        await tx.article.updateMany({
          where: { id: articleId, status: 'UPLOAD_UNKNOWN' },
          data: { status: 'PUBLISHING' },
        });
      return update.count;
    });
    if (!claimed) return this.get(articleId);
    try {
      const post = job.postId
        ? await this.wordpress.getPost(job.postId)
        : await this.wordpress.findPost(articleId);
      if (!post)
        throw new WordPressError(
          'PUBLICATION_RESULT_UNRESOLVED',
          'WordPress 글을 찾지 못했습니다. 중복 생성을 피하기 위해 자동 재시도하지 않습니다.',
          true,
        );
      const media = mediaOf(job);
      if (job.pendingImageId && !media[job.pendingImageId]) {
        const uploaded = await this.wordpress.findMedia(
          articleId,
          job.pendingImageId,
        );
        if (!uploaded)
          throw new WordPressError(
            'PUBLICATION_RESULT_UNRESOLVED',
            '이미지 업로드 결과를 확인하지 못했습니다. WordPress 미디어 목록을 확인해 주세요.',
            true,
          );
        media[job.pendingImageId] = uploaded;
      }
      await this.checkpoint(articleId, owner, {
        postId: post.id,
        media: asJson(media),
        pendingImageId: null,
      });
      if (post.status === 'publish' && job.phase !== 'PUBLISH') {
        throw new WordPressError(
          'PUBLICATION_UNEXPECTED_REMOTE_STATE',
          '게시 준비 도중 WordPress 글이 외부에서 공개되었습니다. 본문과 이미지를 확인해 주세요.',
          true,
        );
      }
      if (post.status === 'publish')
        await this.finish(
          articleId,
          owner,
          post,
          sourcePublicationDate(snapshotOf(job)),
          publicationCategory(snapshotOf(job)),
        );
      else
        await this.checkpoint(articleId, owner, {
          state: 'QUEUED',
          owner: null,
          leaseUntil: null,
          errorCode: null,
          errorMessage: null,
        });
    } catch (error) {
      const code =
        error instanceof WordPressError
          ? error.code
          : 'PUBLICATION_RESULT_UNRESOLVED';
      const message =
        error instanceof WordPressError
          ? error.message
          : 'WordPress 게시 결과를 확인하지 못했습니다.';
      await this.fail(articleId, owner, true, code, message);
    }
    return this.get(articleId);
  }
}
