import type { Actor } from '../auth/auth.http.js';
import { recordActivity } from '../auth/audit.js';
import {
  BadRequestException,
  ConflictException,
  Injectable,
} from '@nestjs/common';
import { ArticlesService } from '../articles/articles.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { publicationSnapshot } from '../publication/publication-content.js';
import type { ApproveArticleDto } from './dto/approve-article.dto.js';
import { isContentBlocks } from '../articles/validation/content-blocks.validator.js';
import { articleSegments } from './review-metadata.js';
import {
  applyEntityChanges,
  entityReviewChecks,
  normalizeName,
} from './entity-operations.js';
import { storeReviewMetadata } from '../articles/validation/review-issues.validator.js';
import { publicationReviewChecks } from './review-checks.js';
import type { ReviewCheck } from './review-checks.js';
import { PublicationFiles } from '../publication/publication-files.service.js';

@Injectable()
export class ReviewService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly articles: ArticlesService,
    private readonly files: PublicationFiles,
  ) {}

  async approve(id: string, input: ApproveArticleDto, actor?: Actor) {
    return this.save(id, input, true, actor);
  }

  async saveDraft(id: string, input: ApproveArticleDto) {
    return this.save(id, input, false);
  }

  private async save(
    id: string,
    input: ApproveArticleDto,
    approve: boolean,
    actor?: Actor,
  ) {
    const article = await this.articles.findOne(id);
    if (
      new Date(input.expectedUpdatedAt).getTime() !==
      new Date(article.updatedAt).getTime()
    ) {
      throw new ConflictException({
        code: 'ARTICLE_CHANGED',
        message:
          '기사 내용이 변경되었습니다. 최신 결과를 불러와 다시 검증해 주세요.',
      });
    }
    if (
      !['IN_REVIEW', 'NEEDS_CONFIRMATION', 'TRANSLATION_FAILED'].includes(
        article.status,
      )
    ) {
      throw new ConflictException({
        code: 'ARTICLE_NOT_REVIEWABLE',
        message: '검증 대기 기사만 수정·승인할 수 있습니다.',
      });
    }
    const textIds = new Set(
      article.contentBlocks.flatMap((block) =>
        block.type === 'image' ? [] : [block.id],
      ),
    );
    const imageIds = new Set(article.images.map((image) => image.id));
    if (
      input.blocks.some((edit) => !textIds.has(edit.id)) ||
      input.captions.some((edit) => !imageIds.has(edit.imageId))
    ) {
      throw new BadRequestException({
        code: 'REVIEW_EDIT_INVALID',
        message: '현재 기사에 없는 문단 또는 이미지입니다.',
      });
    }
    const texts = new Map(
      input.blocks.map((edit) => [edit.id, edit.textEn.trim()]),
    );
    const captions = new Map(
      input.captions.map((edit) => [
        edit.imageId,
        edit.captionEn.trim() || null,
      ]),
    );
    let baseline;
    try {
      baseline = applyEntityChanges(
        articleSegments(article),
        articleSegments(article),
        article.reviewEntities ?? [],
        input.entityEdits ?? [],
      );
    } catch (error) {
      throw new BadRequestException({
        code: 'REVIEW_ENTITY_INVALID',
        message:
          error instanceof Error
            ? error.message
            : '명칭 수정 내용을 확인해 주세요.',
      });
    }
    const baselineTexts = new Map(
      baseline.segments.map((segment) => [segment.key, segment.en]),
    );
    let contentBlocks = article.contentBlocks.map((block) =>
      block.type === 'image'
        ? block
        : {
            ...block,
            textEn:
              texts.get(block.id) ??
              baselineTexts.get(`text:${block.id}`) ??
              block.textEn,
          },
    );
    let images = article.images.map((image) =>
      captions.has(image.id)
        ? { ...image, captionEn: captions.get(image.id)! }
        : {
            ...image,
            captionEn:
              baselineTexts.get(`image:${image.id}`) ?? image.captionEn,
          },
    );
    let reconciled;
    try {
      reconciled = applyEntityChanges(
        baseline.segments,
        articleSegments({ contentBlocks, images }),
        baseline.entities,
      );
    } catch (error) {
      throw new BadRequestException({
        code: 'REVIEW_ENTITY_INVALID',
        message:
          error instanceof Error
            ? error.message
            : '명칭 수정 내용을 확인해 주세요.',
      });
    }
    const segmentTexts = new Map(
      reconciled.segments.map((segment) => [segment.key, segment.en]),
    );
    contentBlocks = contentBlocks.map((block) =>
      block.type === 'image'
        ? block
        : { ...block, textEn: segmentTexts.get(`text:${block.id}`) || null },
    );
    images = images.map((image) => ({
      ...image,
      captionEn: segmentTexts.get(`image:${image.id}`)?.trim() || null,
    }));
    if (
      !isContentBlocks(contentBlocks) ||
      images.some((image) => (image.captionEn?.length ?? 0) > 10000)
    )
      throw new BadRequestException({
        code: 'REVIEW_EDIT_INVALID',
        message: '기사 문구의 길이와 형식을 확인해 주세요.',
      });
    // 명시한 확인 목록은 적용하고, 생략한 경우 수정된 위치의 확인 상태를 해제한다.
    const issueIds = new Set(article.reviewIssues.map((issue) => issue.id));
    if (input.resolvedIssues?.some((issueId) => !issueIds.has(issueId))) {
      // A tab opened before automatic checks were corrected can still submit
      // retired IDs. They belong to this article and do not resolve active IDs.
      const storedIds = await this.articles.storedReviewIssueIds(id);
      if (
        input.resolvedIssues.some(
          (issueId) => !issueIds.has(issueId) && !storedIds.has(issueId),
        )
      )
        throw new BadRequestException({
          code: 'REVIEW_ISSUE_INVALID',
          message: '현재 기사에 없는 확인 필요 항목입니다.',
        });
    }
    const changedKeys = new Set(
      reconciled.segments
        .filter(
          (segment) =>
            articleSegments(article).find((old) => old.key === segment.key)
              ?.en !== segment.en,
        )
        .map((segment) => segment.key),
    );
    const reviewIssues = article.reviewIssues.map((issue) => {
      const entity = reconciled.entities.find(
        (entry) => entry.id === issue.entityId,
      );
      return {
        ...issue,
        resolved: input.resolvedIssues
          ? input.resolvedIssues.includes(issue.id)
          : issue.resolved &&
            !(issue.keys ?? [issue.key]).some((key) => changedKeys.has(key)),
        ...(entity
          ? {
              translation: [
                ...new Set(
                  entity.occurrences
                    .filter((occurrence) => occurrence.role === 'name')
                    .map((occurrence) => occurrence.text),
                ),
              ].join(' / '),
              keys: [
                ...new Set([
                  ...(issue.keys ?? [issue.key]),
                  ...entity.occurrences.map((occurrence) => occurrence.key),
                ]),
              ],
              ...(entity.canonicalEn ? { expected: entity.canonicalEn } : {}),
            }
          : {}),
      };
    });
    for (const entity of reconciled.entities) {
      if (
        !reviewIssues.some(
          (issue) => issue.entityId === entity.id && issue.resolved,
        )
      )
        continue;
      const names = entity.occurrences.filter(
        (occurrence) => occurrence.role === 'name',
      );
      if (
        names.length &&
        new Set(names.map((occurrence) => normalizeName(occurrence.text)))
          .size === 1
      ) {
        entity.canonicalEn ??= names[0].text;
        entity.confirmed = true;
      }
    }
    const entityChecks = entityReviewChecks(
      reconciled.segments,
      reconciled.entities,
      reviewIssues,
    );
    const checks = [
      ...entityChecks,
      ...publicationReviewChecks({ ...article, contentBlocks, images }),
    ].filter((check) => !check.resolved);
    const unresolved = reviewIssues.filter((issue) => !issue.resolved).length;
    if (approve) {
      for (const issue of reviewIssues.filter((issue) => !issue.resolved))
        checks.push({
          id: `unresolved:${issue.id}`,
          issueId: issue.id,
          key: issue.key,
          label: '확인 필요',
          message: issue.reason,
          resolved: false,
          action: 'edit',
          code: 'REVIEW_ISSUES_UNRESOLVED',
        });
      if (checks.length)
        throw new ConflictException({
          code: checks[0].code,
          message: checks[0].message,
          checks,
        });
      const snapshot = publicationSnapshot({
        ...article,
        contentBlocks,
        images,
        publishedAt: article.publishedAt ? new Date(article.publishedAt) : null,
      });
      const fileChecks: ReviewCheck[] = [];
      for (const image of snapshot.images) {
        try {
          await this.files.read(id, image);
        } catch {
          fileChecks.push({
            id: `image-file:${image.id}`,
            key: `image:${image.id}`,
            label: '이미지 파일 확인',
            message:
              '기사 이미지 파일이 없거나 지원하지 않는 형식입니다. 원문을 다시 수집해 주세요.',
            code: 'PUBLICATION_IMAGE_UNAVAILABLE',
            resolved: false,
            action: 'refresh',
          });
        }
      }
      if (fileChecks.length)
        throw new ConflictException({
          code: fileChecks[0].code,
          message: fileChecks[0].message,
          checks: fileChecks,
        });
    }
    const edited =
      JSON.stringify(contentBlocks) !== JSON.stringify(article.contentBlocks) ||
      JSON.stringify(images) !== JSON.stringify(article.images);
    const version = article.contentVersion + (edited ? 1 : 0);
    const reviewedAt = new Date();
    await this.prisma.$transaction(async (tx) => {
      const saved = await tx.article.updateMany({
        where: {
          id,
          status: article.status,
          updatedAt: new Date(input.expectedUpdatedAt),
        },
        data: {
          contentBlocks,
          status: approve
            ? 'APPROVED'
            : unresolved || checks.length
              ? 'NEEDS_CONFIRMATION'
              : 'IN_REVIEW',
          contentVersion: version,
          reviewedVersion: approve ? version : null,
          reviewedAt: approve ? reviewedAt : null,
          reviewIssues: storeReviewMetadata(reviewIssues, reconciled.entities),
          updatedAt: new Date(
            Math.max(Date.now(), new Date(article.updatedAt).getTime() + 1),
          ),
        },
      });
      if (!saved.count)
        throw new ConflictException({
          code: 'ARTICLE_CHANGED',
          message:
            '기사 내용이 변경되었습니다. 최신 결과를 불러와 다시 검증해 주세요.',
        });
      if (approve)
        await recordActivity(tx, actor, 'ARTICLE_APPROVED', id, {
          contentVersion: version,
        });
      for (const image of images) {
        if (
          image.captionEn ===
          article.images.find((original) => original.id === image.id)?.captionEn
        )
          continue;
        await tx.articleImage.update({
          where: { articleId_id: { articleId: id, id: image.id } },
          data: { captionEn: image.captionEn },
        });
      }
    });
    return this.articles.findOne(id);
  }
}
