import { ConflictException, Injectable } from '@nestjs/common';
import type { ArticleStatus } from '../generated/prisma/client.js';
import { ArticlesService } from '../articles/articles.service.js';
import type { ArticleResponse } from '../articles/article.types.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { LlmClient } from './llm.client.js';
import type { TranslationItem } from './llm.client.js';

// 이 상태일 때만 번역을 시작할 수 있다 (번역 중, 승인, 게시 단계는 제외)
const TRANSLATABLE: ArticleStatus[] = [
  'COLLECTED',
  'TRANSLATION_FAILED',
  'NEEDS_CONFIRMATION',
  'IN_REVIEW',
  'REJECTED',
];

// 사진 설명은 블록 id와 겹치지 않게 앞에 붙여서 보낸다
const CAPTION_PREFIX = 'image:';

@Injectable()
export class TranslationService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly articles: ArticlesService,
    private readonly llm: LlmClient,
  ) {}

  async translateArticle(id: string): Promise<ArticleResponse> {
    const article = await this.articles.findOne(id); // 없으면 404

    // 1. 상태를 TRANSLATING으로 바꾼다. 이미 번역 중이면 여기서 막힌다.
    const started = await this.prisma.article.updateMany({
      where: { id, status: { in: TRANSLATABLE } },
      data: { status: 'TRANSLATING' },
    });
    if (started.count === 0) {
      throw new ConflictException({
        code: 'ARTICLE_NOT_TRANSLATABLE',
        message: `지금 상태(${article.status})에서는 번역할 수 없습니다.`,
      });
    }

    // 2. 번역할 조각 모으기: 제목, 부제, 문단, 사진 설명
    const items: TranslationItem[] = [];
    for (const block of article.contentBlocks) {
      if (block.type !== 'image' && block.textKo.trim()) {
        items.push({ id: block.id, textKo: block.textKo });
      }
    }
    for (const image of article.images) {
      if (image.captionKo?.trim()) {
        items.push({ id: CAPTION_PREFIX + image.id, textKo: image.captionKo });
      }
    }

    // 3. OpenAI 번역. 실패하면 TRANSLATION_FAILED로 바꾸고 오류를 그대로 돌려준다.
    let translated: Map<string, string>;
    try {
      const result = await this.llm.translate(items);
      translated = new Map(result.map((item) => [item.id, item.textEn]));
    } catch (error) {
      await this.prisma.article.update({
        where: { id },
        data: { status: 'TRANSLATION_FAILED' },
      });
      throw error;
    }

    // 4. 번역 결과를 저장하고 상태를 IN_REVIEW(검토 대기)로 바꾼다.
    const contentBlocks = article.contentBlocks.map((block) =>
      block.type === 'image'
        ? block
        : { ...block, textEn: translated.get(block.id) ?? null },
    );
    await this.prisma.$transaction([
      this.prisma.article.update({
        where: { id },
        data: { contentBlocks, status: 'IN_REVIEW' },
      }),
      ...article.images.map((image) =>
        this.prisma.articleImage.update({
          where: { articleId_id: { articleId: id, id: image.id } },
          data: {
            captionEn: translated.get(CAPTION_PREFIX + image.id) ?? null,
          },
        }),
      ),
    ]);

    return this.articles.findOne(id);
  }
}