import {
  BadRequestException,
  ConflictException,
  Injectable,
  InternalServerErrorException,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { CreateArticleDto } from './dto/create-article.dto.js';
import type { ListArticlesDto } from './dto/list-articles.dto.js';
import type {
  ArticleResponse,
  ArticleSummaryResponse,
} from './article.types.js';
import { isContentBlocks } from './validation/content-blocks.validator.js';
import type { UpdateSourceDateDto } from './dto/update-source-date.dto.js';
import type { UpdateCategoryDto } from './dto/update-category.dto.js';
import { sourcePublicationDate } from '../publication/publication-content.js';
import { toReviewIssues } from './validation/review-issues.validator.js';
import {
  articleSegments,
  readArticleReview,
  reviewIssueDisplayReason,
} from '../review/review-metadata.js';

const articleSelect = {
  id: true,
  sourceUrl: true,
  sourceBoardId: true,
  category: true,
  contentBlocks: true,
  authorName: true,
  status: true,
  publishedUrl: true,
  publishedAt: true,
  createdAt: true,
  updatedAt: true,
  contentVersion: true,
  reviewedVersion: true,
  reviewedAt: true,
  translationInstructions: true,
  translationProvider: true,
  translationModel: true,
  translatedAt: true,
  reviewIssues: true,
  images: {
    orderBy: { position: 'asc' },
    select: {
      id: true,
      sourceUrl: true,
      url: true,
      captionKo: true,
      captionEn: true,
      href: true,
    },
  },
} satisfies Prisma.ArticleSelect;

type ArticleRecord = Prisma.ArticleGetPayload<{ select: typeof articleSelect }>;

function toArticle(
  record: ArticleRecord,
  publicBaseUrl: string,
): ArticleResponse {
  if (!isContentBlocks(record.contentBlocks)) {
    throw new InternalServerErrorException({
      code: 'ARTICLE_CONTENT_INVALID',
      message: '저장된 기사 구조를 확인해 주세요.',
    });
  }
  const segments = articleSegments({
    contentBlocks: record.contentBlocks,
    images: record.images,
  });
  const review = readArticleReview(record.reviewIssues, segments);
  return {
    id: record.id,
    sourceUrl: record.sourceUrl,
    sourceBoardId: record.sourceBoardId,
    category: record.category,
    contentBlocks: record.contentBlocks,
    images: record.images.map((image) => ({
      ...image,
      url: image.url.startsWith('/')
        ? new URL(image.url, publicBaseUrl).toString()
        : image.url,
    })),
    authorName: record.authorName,
    publishedAt: record.publishedAt?.toISOString() ?? null,
    createdAt: record.createdAt.toISOString(),
    updatedAt: record.updatedAt.toISOString(),
    status: record.status,
    publishedUrl: record.publishedUrl,
    contentVersion: record.contentVersion,
    reviewedVersion: record.reviewedVersion,
    reviewedAt: record.reviewedAt?.toISOString() ?? null,
    translationInstructions: record.translationInstructions,
    translationProvider: record.translationProvider,
    translationModel: record.translationModel,
    translatedAt: record.translatedAt?.toISOString() ?? null,
    reviewIssues: review.issues.map((issue) => ({
      ...issue,
      reason: reviewIssueDisplayReason(
        issue,
        review.entities.find((entity) => entity.id === issue.entityId),
        segments,
      ),
    })),
    reviewEntities: review.entities,
  };
}

function toSummary(
  record: ArticleRecord,
  publicBaseUrl: string,
): ArticleSummaryResponse {
  const article = toArticle(record, publicBaseUrl);
  const titles = article.contentBlocks.filter(
    (block): block is Exclude<typeof block, { type: 'image' }> =>
      block.type === 'title',
  );
  const firstImage = article.contentBlocks.find(
    (block) => block.type === 'image',
  );
  return {
    id: article.id,
    sourceUrl: article.sourceUrl,
    sourceBoardId: article.sourceBoardId,
    category: article.category,
    authorName: article.authorName,
    publishedAt: article.publishedAt,
    createdAt: article.createdAt,
    updatedAt: article.updatedAt,
    status: article.status,
    publishedUrl: article.publishedUrl,
    contentVersion: article.contentVersion,
    reviewedVersion: article.reviewedVersion,
    reviewedAt: article.reviewedAt,
    translationInstructions: article.translationInstructions,
    translationProvider: article.translationProvider,
    translationModel: article.translationModel,
    translatedAt: article.translatedAt,
    titleKo: titles.map((block) => block.textKo).join('\n'),
    titleEn: titles.every((block) => block.textEn !== null)
      ? titles.map((block) => block.textEn).join('\n')
      : null,
    thumbnailUrl:
      firstImage?.type === 'image'
        ? (article.images.find((image) => image.id === firstImage.imageId)
            ?.url ?? null)
        : null,
  };
}

@Injectable()
export class ArticlesService {
  private readonly publicBaseUrl: string;

  constructor(
    private readonly prisma: PrismaService,
    config: ConfigService,
  ) {
    this.publicBaseUrl = config.getOrThrow<string>('PUBLIC_BASE_URL');
  }

  async create(
    input: CreateArticleDto,
    articleId?: string,
  ): Promise<ArticleResponse> {
    const imageIds = new Set(input.images.map((image) => image.id));
    const referencedImages = new Set(
      input.contentBlocks.flatMap((block) =>
        block.type === 'image' ? [block.imageId] : [],
      ),
    );
    if (
      imageIds.size !== input.images.length ||
      [...referencedImages].some((id) => !imageIds.has(id)) ||
      [...imageIds].some((id) => !referencedImages.has(id))
    ) {
      throw new BadRequestException({
        code: 'ARTICLE_IMAGE_REFERENCE_INVALID',
        message:
          '이미지 ID는 중복될 수 없으며 본문 이미지 블록과 일치해야 합니다.',
      });
    }
    const url = new URL(input.sourceUrl);
    url.hash = '';
    try {
      const record = await this.prisma.article.create({
        data: {
          id: articleId,
          sourceUrl: url.toString(),
          sourceBoardId: input.sourceBoardId,
          category: input.category,
          contentBlocks: input.contentBlocks,
          authorName: input.authorName,
          publishedAt:
            input.publishedAt === null ? null : new Date(input.publishedAt),
          collectionHistory: {
            create: {
              titleKo:
                input.contentBlocks
                  .flatMap((block) =>
                    block.type === 'title' ? [block.textKo] : [],
                  )
                  .join('\n') || '제목 없는 기사',
            },
          },
          images: {
            create: input.images.map((image, position) => ({
              id: image.id,
              sourceUrl: image.sourceUrl,
              url: image.url,
              captionKo: image.captionKo,
              captionEn: image.captionEn,
              href: image.href,
              position,
            })),
          },
        },
        select: articleSelect,
      });
      return toArticle(record, this.publicBaseUrl);
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        throw new ConflictException({
          code: 'ARTICLE_ALREADY_EXISTS',
          message: '이미 등록된 기사입니다.',
        });
      }
      throw error;
    }
  }

  async findBySourceUrl(sourceUrl: string): Promise<ArticleResponse | null> {
    const article = await this.prisma.article.findUnique({
      where: { sourceUrl },
      select: articleSelect,
    });
    return article ? toArticle(article, this.publicBaseUrl) : null;
  }

  async findAll(query: ListArticlesDto) {
    const rows = await this.prisma.article.findMany({
      where: {
        ...(query.after ? { id: { gt: query.after } } : {}),
        ...(query.status ? { status: query.status } : {}),
        ...(query.category ? { category: query.category } : {}),
      },
      orderBy: { id: 'asc' },
      take: query.limit + 1,
      select: articleSelect,
    });
    const hasMore = rows.length > query.limit;
    const items = rows
      .slice(0, query.limit)
      .map((row) => toSummary(row, this.publicBaseUrl));
    return { items, nextCursor: hasMore ? items.at(-1)!.id : null };
  }

  async summariesByIds(ids: string[]): Promise<ArticleSummaryResponse[]> {
    const rows = await this.prisma.article.findMany({
      where: { id: { in: ids } },
      select: articleSelect,
    });
    return rows.map((row) => toSummary(row, this.publicBaseUrl));
  }

  async updateSourceDate(
    id: string,
    input: UpdateSourceDateDto,
  ): Promise<ArticleResponse> {
    sourcePublicationDate({
      sourceRegisteredAt: input.publishedAt,
    });
    const article = await this.findOne(id);
    if (Date.parse(article.updatedAt) !== Date.parse(input.expectedUpdatedAt))
      throw new ConflictException({
        code: 'ARTICLE_CHANGED',
        message: '기사가 변경되었습니다. 최신 내용을 확인해 주세요.',
      });
    if (
      ![
        'COLLECTED',
        'IN_REVIEW',
        'NEEDS_CONFIRMATION',
        'TRANSLATION_FAILED',
        'APPROVED',
        'UPLOAD_FAILED',
      ].includes(article.status)
    )
      throw new ConflictException({
        code: 'ARTICLE_NOT_REVIEWABLE',
        message: '현재 상태에서는 원문 게시일을 수정할 수 없습니다.',
      });
    const previous = await this.prisma.publication.findUnique({
      where: { articleId: id },
    });
    if (
      previous &&
      !(
        previous.state === 'FAILED' &&
        previous.phase === 'QUEUED' &&
        !previous.postId &&
        !previous.pendingImageId &&
        Object.keys(previous.media as object).length === 0
      )
    )
      throw new ConflictException({
        code: 'PUBLICATION_CONTENT_CHANGED',
        message:
          '이미 게시 작업이 시작된 기사입니다. 게시 결과를 먼저 확인해 주세요.',
      });
    if (
      article.publishedAt &&
      Date.parse(article.publishedAt) === Date.parse(input.publishedAt)
    )
      return article;
    const hasEnglish = article.contentBlocks.some(
      (block) => block.type !== 'image' && block.textEn?.trim(),
    );
    const saved = await this.prisma.article.updateMany({
      where: {
        id,
        status: article.status,
        updatedAt: new Date(input.expectedUpdatedAt),
      },
      data: {
        publishedAt: new Date(input.publishedAt),
        contentVersion: { increment: 1 },
        reviewedVersion: null,
        reviewedAt: null,
        status: article.reviewIssues.some((issue) => !issue.resolved)
          ? 'NEEDS_CONFIRMATION'
          : hasEnglish
            ? 'IN_REVIEW'
            : 'COLLECTED',
        updatedAt: new Date(
          Math.max(Date.now(), Date.parse(article.updatedAt) + 1),
        ),
      },
    });
    if (!saved.count)
      throw new ConflictException({
        code: 'ARTICLE_CHANGED',
        message: '기사가 변경되었습니다. 최신 내용을 확인해 주세요.',
      });
    return this.findOne(id);
  }

  async findOne(id: string): Promise<ArticleResponse> {
    const article = await this.prisma.article.findUnique({
      where: { id },
      select: articleSelect,
    });
    if (!article) {
      throw new NotFoundException({
        code: 'ARTICLE_NOT_FOUND',
        message: '기사를 찾을 수 없습니다.',
      });
    }
    return toArticle(article, this.publicBaseUrl);
  }

  async storedReviewIssueIds(id: string): Promise<Set<string>> {
    const record = await this.prisma.article.findUnique({
      where: { id },
      select: { reviewIssues: true },
    });
    return new Set(
      toReviewIssues(record?.reviewIssues).map((issue) => issue.id),
    );
  }

  async updateCategory(
    id: string,
    input: UpdateCategoryDto,
  ): Promise<ArticleResponse> {
    const article = await this.findOne(id);
    if (Date.parse(article.updatedAt) !== Date.parse(input.expectedUpdatedAt))
      throw new ConflictException({
        code: 'ARTICLE_CHANGED',
        message: '기사가 변경되었습니다. 최신 내용을 확인하세요.',
      });
    if (
      ![
        'COLLECTED',
        'IN_REVIEW',
        'NEEDS_CONFIRMATION',
        'TRANSLATION_FAILED',
        'APPROVED',
        'UPLOAD_FAILED',
      ].includes(article.status)
    )
      throw new ConflictException({
        code: 'ARTICLE_NOT_REVIEWABLE',
        message: '현재 상태에서는 분류를 변경할 수 없습니다.',
      });
    const job = await this.prisma.publication.findUnique({
      where: { articleId: id },
    });
    if (
      job &&
      !(
        job.state === 'FAILED' &&
        job.phase === 'QUEUED' &&
        !job.postId &&
        !job.pendingImageId &&
        Object.keys(job.media as object).length === 0
      )
    )
      throw new ConflictException({
        code: 'PUBLICATION_CONTENT_CHANGED',
        message:
          '게시 작업이 시작된 기사입니다. 기존 게시 결과부터 확인하세요.',
      });
    if (article.category === input.category) return article;
    const updated = await this.prisma.article.updateMany({
      where: {
        id,
        status: article.status,
        updatedAt: new Date(input.expectedUpdatedAt),
      },
      data: {
        category: input.category,
        contentVersion: { increment: 1 },
        reviewedVersion: null,
        reviewedAt: null,
        status: article.reviewIssues.some((issue) => !issue.resolved)
          ? 'NEEDS_CONFIRMATION'
          : article.contentBlocks.some(
                (block) => block.type !== 'image' && block.textEn?.trim(),
              )
            ? 'IN_REVIEW'
            : 'COLLECTED',
        updatedAt: new Date(
          Math.max(Date.now(), Date.parse(article.updatedAt) + 1),
        ),
      },
    });
    if (!updated.count)
      throw new ConflictException({
        code: 'ARTICLE_CHANGED',
        message: '기사가 변경되었습니다. 다시 조회하세요.',
      });
    return this.findOne(id);
  }
}
