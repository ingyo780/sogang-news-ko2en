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

@Injectable()
export class ReviewService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly articles: ArticlesService,
  ) {}

  async approve(id: string, input: ApproveArticleDto) {
    return this.save(id, input, true);
  }

  async saveDraft(id: string, input: ApproveArticleDto) {
    return this.save(id, input, false);
  }

  private async save(id: string, input: ApproveArticleDto, approve: boolean) {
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
    const contentBlocks = article.contentBlocks.map((block) =>
      block.type === 'image'
        ? block
        : { ...block, textEn: texts.get(block.id) ?? block.textEn },
    );
    const images = article.images.map((image) =>
      captions.has(image.id)
        ? { ...image, captionEn: captions.get(image.id)! }
        : image,
    );
    if (!isContentBlocks(contentBlocks))
      throw new BadRequestException({
        code: 'REVIEW_EDIT_INVALID',
        message: '기사 문구의 길이와 형식을 확인해 주세요.',
      });
    const allChecks = [...textIds]
      .map((key) => `text:${key}`)
      .concat([...imageIds].map((key) => `image:${key}`));
    if (input.reviewChecks?.some((key) => !allChecks.includes(key)))
      throw new BadRequestException({
        code: 'REVIEW_CHECK_INVALID',
        message: '현재 기사에 없는 확인 항목입니다.',
      });
    const changedKeys = new Set([
      ...input.blocks
        .filter((edit) =>
          article.contentBlocks.some(
            (block) =>
              block.type !== 'image' &&
              block.id === edit.id &&
              block.textEn !== edit.textEn.trim(),
          ),
        )
        .map((edit) => `text:${edit.id}`),
      ...input.captions
        .filter((edit) =>
          article.images.some(
            (image) =>
              image.id === edit.imageId &&
              image.captionEn !== (edit.captionEn.trim() || null),
          ),
        )
        .map((edit) => `image:${edit.imageId}`),
    ]);
    const reviewChecks =
      input.reviewChecks ??
      (approve
        ? allChecks
        : article.reviewChecks.filter((key) => !changedKeys.has(key)));
    // 확인 필요 항목: 보낸 ID 목록을 '확인 완료'로 저장한다. 목록을 안 보내면 저장된 상태 유지
    const issueIds = new Set(article.reviewIssues.map((issue) => issue.id));
    if (input.resolvedIssues?.some((issueId) => !issueIds.has(issueId)))
      throw new BadRequestException({
        code: 'REVIEW_ISSUE_INVALID',
        message: '현재 기사에 없는 확인 필요 항목입니다.',
      });
    const reviewIssues = article.reviewIssues.map((issue) => ({
      ...issue,
      resolved: input.resolvedIssues
        ? input.resolvedIssues.includes(issue.id)
        : issue.resolved,
    }));
    const unresolved = reviewIssues.filter((issue) => !issue.resolved).length;
    if (approve && unresolved)
      throw new ConflictException({
        code: 'REVIEW_ISSUES_UNRESOLVED',
        message: `확인 필요 항목 ${unresolved}개를 모두 확인한 뒤 검사 완료해 주세요.`,
      });
    if (approve)
      publicationSnapshot({
        ...article,
        contentBlocks,
        images,
        publishedAt: article.publishedAt ? new Date(article.publishedAt) : null,
      });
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
            : unresolved
              ? 'NEEDS_CONFIRMATION'
              : 'IN_REVIEW',
          contentVersion: version,
          reviewedVersion: approve ? version : null,
          reviewedAt: approve ? reviewedAt : null,
          reviewChecks,
          reviewIssues,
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
      for (const edit of input.captions) {
        await tx.articleImage.update({
          where: { articleId_id: { articleId: id, id: edit.imageId } },
          data: { captionEn: captions.get(edit.imageId) ?? null },
        });
      }
    });
    return this.articles.findOne(id);
  }
}
