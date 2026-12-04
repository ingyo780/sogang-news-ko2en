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
  ReviewIssue,
} from './article.types.js';
import { isContentBlocks } from './validation/content-blocks.validator.js';

const articleSelect = {
  id: true,
  sourceUrl: true,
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
  reviewChecks: true,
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

// DB에 저장된 확인 필요 항목 중 모양이 맞는 것만 돌려준다
function toReviewIssues(value: unknown): ReviewIssue[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item: unknown) =>
    item &&
    typeof item === 'object' &&
    'id' in item &&
    'key' in item &&
    'reason' in item &&
    'resolved' in item &&
    typeof item.id === 'string' &&
    typeof item.key === 'string' &&
    typeof item.reason === 'string' &&
    typeof item.resolved === 'boolean'
      ? [
          {
            id: item.id,
            key: item.key,
            reason: item.reason,
            resolved: item.resolved,
          },
        ]
      : [],
  );
}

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
  return {
    id: record.id,
    sourceUrl: record.sourceUrl,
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
    reviewChecks: Array.isArray(record.reviewChecks)
      ? record.reviewChecks.filter(
          (item): item is string => typeof item === 'string',
        )
      : [],
    reviewIssues: toReviewIssues(record.reviewIssues),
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
          contentBlocks: input.contentBlocks,
          authorName: input.authorName,
          publishedAt:
            input.publishedAt === null ? null : new Date(input.publishedAt),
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
}
