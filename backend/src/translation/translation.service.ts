import {
  ConflictException,
  Injectable,
  Logger,
  UnprocessableEntityException,
} from '@nestjs/common';
import type { OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import type { ArticleStatus } from '../generated/prisma/client.js';
import { ArticlesService } from '../articles/articles.service.js';
import type { ArticleResponse } from '../articles/article.types.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { LlmClient } from './llm.client.js';
import type { GlossaryEntry, TranslationItem } from './llm.client.js';
import { ORG_UNITS } from './org-units.js';
import type { TranslateArticleDto } from './dto/translate-article.dto.js';
import {
  articleSegments,
  buildTranslationReview,
} from '../review/review-metadata.js';
import { storeReviewMetadata } from '../articles/validation/review-issues.validator.js';
import {
  matchingOrgUnits,
  nameSpans,
  normalizeName,
} from '../review/entity-operations.js';
import {
  organizationGlossary,
  officialOrganization,
} from './organization-names.js';
import { consistentTranslationNames } from './consistent-names.js';
import type { TranslationContext } from './translation-provider.js';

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
const TRANSLATION_HEARTBEAT_MS = 30_000;
const TRANSLATION_EXPIRY_MS = 5 * 60_000;

// 기사에 실제로 나오는 부서만 직제기구표에서 고른다
function pickOrgUnits(texts: string[]): GlossaryEntry[] {
  return organizationGlossary(texts);
}

@Injectable()
export class TranslationService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(TranslationService.name);
  private recoveryTimer?: ReturnType<typeof setInterval>;
  private recovery?: Promise<unknown>;

  constructor(
    private readonly prisma: PrismaService,
    private readonly articles: ArticlesService,
    private readonly llm: LlmClient,
  ) {}

  onModuleInit() {
    const recover = () => {
      this.recovery ??= this.prisma.article
        .updateMany({
          where: {
            status: 'TRANSLATING',
            updatedAt: { lt: new Date(Date.now() - TRANSLATION_EXPIRY_MS) },
          },
          data: { status: 'TRANSLATION_FAILED' },
        })
        .catch(() =>
          this.logger.warn('Could not recover interrupted translations.'),
        )
        .finally(() => {
          this.recovery = undefined;
        });
    };
    this.recoveryTimer = setInterval(recover, TRANSLATION_HEARTBEAT_MS);
    this.recoveryTimer.unref();
    recover();
  }

  onModuleDestroy() {
    clearInterval(this.recoveryTimer);
  }

  async translateArticle(
    id: string,
    input: TranslateArticleDto = {},
    context?: TranslationContext,
  ): Promise<ArticleResponse> {
    if (context) context = { ...context, articleId: id };
    const article = await this.articles.findOne(id); // 없으면 404
    if (
      input.expectedUpdatedAt &&
      new Date(input.expectedUpdatedAt).getTime() !==
        new Date(article.updatedAt).getTime()
    ) {
      throw new ConflictException({
        code: 'ARTICLE_CHANGED',
        message:
          '기사 내용이 변경되었습니다. 최신 결과를 불러와 다시 번역해 주세요.',
      });
    }
    this.llm.assertConfigured(context);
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
    if (!items.length) {
      throw new UnprocessableEntityException({
        code: 'TRANSLATION_EMPTY_SOURCE',
        message: '번역할 원문이 없습니다. 기사를 다시 수집해 주세요.',
      });
    }
    const sourceVersion = new Date(
      input.expectedUpdatedAt ?? article.updatedAt,
    );
    const startedAt = new Date(
      Math.max(Date.now(), sourceVersion.getTime() + 1),
    );

    // 1. 상태를 TRANSLATING으로 바꾼다. 이미 번역 중이면 여기서 막힌다.
    const started = await this.prisma.article.updateMany({
      where: { id, status: { in: TRANSLATABLE }, updatedAt: sourceVersion },
      data: { status: 'TRANSLATING', updatedAt: startedAt },
    });
    if (started.count === 0) {
      throw new ConflictException({
        code: 'ARTICLE_NOT_TRANSLATABLE',
        message: `지금 상태(${article.status})에서는 번역할 수 없습니다.`,
      });
    }

    let lockAt = startedAt;
    let renewal: Promise<void> | undefined;
    const lock = () => ({
      id,
      status: 'TRANSLATING' as const,
      updatedAt: lockAt,
    });
    const heartbeat = setInterval(() => {
      if (renewal) return;
      const next = new Date(Math.max(Date.now(), lockAt.getTime() + 1));
      renewal = this.prisma.article
        .updateMany({ where: lock(), data: { updatedAt: next } })
        .then(({ count }) => {
          if (count) lockAt = next;
        })
        .catch(() => this.logger.warn('Could not renew translation state.'))
        .finally(() => {
          renewal = undefined;
        });
    }, TRANSLATION_HEARTBEAT_MS);
    heartbeat.unref();
    const stopHeartbeat = async () => {
      clearInterval(heartbeat);
      await renewal;
    };

    try {
      // 3. 직제기구표에서 이 기사에 나오는 부서명을 골라 같이 보낸다.
      const glossary = pickOrgUnits(items.map((item) => item.textKo));
      const previousEntities = article.reviewEntities ?? [];
      const sourceByKey = new Map(
        items.map((item) => [
          item.id.startsWith(CAPTION_PREFIX) ? item.id : `text:${item.id}`,
          item.textKo,
        ]),
      );
      for (const entity of previousEntities) {
        if (!entity.confirmed || !entity.canonicalEn) continue;
        const unit = officialOrganization(entity.source);
        if (
          unit &&
          (entity.kind !== 'organization' ||
            (entity.officialSource !== unit.ko &&
              entity.occurrences.length > 0 &&
              !entity.occurrences.every(
                ({ key }) =>
                  officialOrganization(
                    entity.source,
                    sourceByKey.get(key) ?? '',
                  )?.ko === unit.ko,
              )))
        )
          continue;
        if (
          previousEntities.filter(
            (other) =>
              other.kind === entity.kind && other.source === entity.source,
          ).length > 1
        )
          continue;
        const canonicalKo = unit?.ko ?? entity.source;
        const existing = glossary.find((entry) => entry.ko === canonicalKo);
        if (existing) existing.en = entity.canonicalEn;
        else glossary.push({ ko: entity.source, en: entity.canonicalEn });
        if (
          canonicalKo !== entity.source &&
          !glossary.some((entry) => entry.ko === entity.source)
        )
          glossary.push({ ko: entity.source, en: entity.canonicalEn });
        if (
          canonicalKo !== entity.source &&
          !glossary.some((entry) => entry.ko === canonicalKo)
        )
          glossary.push({ ko: canonicalKo, en: entity.canonicalEn });
        if (entity.kind === 'organization')
          for (const entry of glossary) {
            if (officialOrganization(entry.ko)?.ko === canonicalKo)
              entry.en = entity.canonicalEn;
          }
      }
      this.logger.log(
        `직제기구표 부서명 ${glossary.length}개를 함께 보냅니다.`,
      );

      const rawResult = await this.llm.translate(
        items,
        glossary,
        input.instructions?.trim() ?? '',
        previousEntities,
        context,
      );
      const result = consistentTranslationNames(
        rawResult,
        items,
        glossary,
        previousEntities,
      );
      const translated = new Map(result.map((item) => [item.id, item.textEn]));
      const contentBlocks = article.contentBlocks.map((block) =>
        block.type === 'image'
          ? block
          : { ...block, textEn: translated.get(block.id) ?? null },
      );
      // [확인 필요]를 어느 문단·캡션의 것인지와 함께 저장한다
      // 1) 코드가 점검한 직제기구표 명칭 누락  2) AI가 표시한 불확실한 이름
      const textKo = new Map(items.map((item) => [item.id, item.textKo]));
      const officialChecks = result.flatMap((item) => {
        const english = normalizeName(item.textEn);
        return matchingOrgUnits(textKo.get(item.id) ?? '', ORG_UNITS)
          .map((unit) => glossary.find((entry) => entry.ko === unit.ko) ?? unit)
          .filter((unit) => !nameSpans(english, normalizeName(unit.en)).length)
          .map((unit) => ({
            key: item.id.startsWith(CAPTION_PREFIX)
              ? item.id
              : `text:${item.id}`,
            unit,
          }));
      });
      const review = buildTranslationReview(
        result,
        glossary,
        article.reviewIssues,
        previousEntities,
        officialChecks,
        articleSegments({
          contentBlocks,
          images: article.images.map((image) => ({
            ...image,
            captionEn: translated.get(CAPTION_PREFIX + image.id) ?? null,
          })),
        }),
      );
      const reviewIssues = review.issues;
      this.logger.log(`확인 필요 항목 ${reviewIssues.length}개를 저장합니다.`);
      await stopHeartbeat();
      await this.prisma.$transaction(async (tx) => {
        const saved = await tx.article.updateMany({
          where: lock(),
          data: {
            contentBlocks,
            // 확인 필요 항목이 있으면 담당자 확인이 끝날 때까지 '확인 필요' 상태로 둔다
            status: reviewIssues.some((issue) => !issue.resolved)
              ? 'NEEDS_CONFIRMATION'
              : 'IN_REVIEW',
            contentVersion: { increment: 1 },
            reviewedVersion: null,
            reviewedAt: null,
            reviewIssues: storeReviewMetadata(reviewIssues, review.entities),
            translationInstructions: input.instructions?.trim() || null,
            ...(context
              ? {
                  translationProvider: context.provider,
                  translationModel: context.model,
                  translatedAt: new Date(),
                }
              : {}),
          },
        });
        if (!saved.count)
          throw new ConflictException({
            code: 'ARTICLE_TRANSLATION_CHANGED',
            message: '번역 중 기사 상태가 변경되어 결과를 저장하지 않았습니다.',
          });
        for (const image of article.images) {
          await tx.articleImage.update({
            where: { articleId_id: { articleId: id, id: image.id } },
            data: {
              captionEn: translated.get(CAPTION_PREFIX + image.id) ?? null,
            },
          });
        }
      });
    } catch (error) {
      await stopHeartbeat();
      try {
        await this.prisma.article.updateMany({
          where: lock(),
          data: { status: 'TRANSLATION_FAILED' },
        });
      } catch {
        this.logger.error(
          'Could not release translation state. Check database availability.',
        );
      }
      throw error;
    }

    return this.articles.findOne(id);
  }
}
