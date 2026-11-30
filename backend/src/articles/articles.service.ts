import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { CreateArticleDto } from './dto/create-article.dto.js';
import type { ListArticlesDto } from './dto/list-articles.dto.js';

const articleSelect = {
  id: true,
  sourceUrl: true,
  titleKo: true,
  bodyKo: true,
  publishedAt: true,
  createdAt: true,
  updatedAt: true,
} satisfies Prisma.ArticleSelect;

@Injectable()
export class ArticlesService {
  constructor(private readonly prisma: PrismaService) {}

  async create(input: CreateArticleDto) {
    const url = new URL(input.sourceUrl);
    url.hash = '';
    try {
      return await this.prisma.article.create({
        data: {
          sourceUrl: url.toString(),
          titleKo: input.titleKo,
          bodyKo: input.bodyKo,
          publishedAt: input.publishedAt === undefined ? undefined : new Date(input.publishedAt),
        },
        select: articleSelect,
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new ConflictException({
          code: 'ARTICLE_ALREADY_EXISTS', message: '이미 등록된 기사입니다.',
        });
      }
      throw error;
    }
  }

  async findAll(query: ListArticlesDto) {
    const rows = await this.prisma.article.findMany({
      where: query.after ? { id: { gt: query.after } } : undefined,
      orderBy: { id: 'asc' },
      take: query.limit + 1,
      select: { ...articleSelect, bodyKo: false },
    });
    const hasMore = rows.length > query.limit;
    const items = rows.slice(0, query.limit);
    return { items, nextCursor: hasMore ? items.at(-1)!.id : null };
  }

  async findOne(id: string) {
    const article = await this.prisma.article.findUnique({ where: { id }, select: articleSelect });
    if (!article) {
      throw new NotFoundException({ code: 'ARTICLE_NOT_FOUND', message: '기사를 찾을 수 없습니다.' });
    }
    return article;
  }
}
