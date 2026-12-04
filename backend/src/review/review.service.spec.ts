import { NotFoundException } from '@nestjs/common';
import type { ArticleResponse } from '../articles/article.types.js';
import type { ArticlesService } from '../articles/articles.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { ReviewService } from './review.service.js';
import { ApproveArticleDto } from './dto/approve-article.dto.js';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';

function setup() {
  const article: ArticleResponse = {
    id: '11111111-1111-4111-8111-111111111111',
    sourceUrl: 'https://www.sogang.ac.kr/ko/detail/1',
    status: 'IN_REVIEW',
    authorName: null,
    publishedAt: null,
    publishedUrl: null,
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
    contentVersion: 1,
    reviewedVersion: null,
    reviewedAt: null,
    translationInstructions: null,
    reviewChecks: [],
    reviewIssues: [],
    contentBlocks: [
      { id: 'title', type: 'title', textKo: '제목', textEn: 'Title' },
      { type: 'image', imageId: 'photo' },
      { id: 'body', type: 'paragraph', textKo: '본문', textEn: 'Body' },
    ],
    images: [
      {
        id: 'photo',
        sourceUrl: 'https://www.sogang.ac.kr/image.png',
        url: '/uploads/articles/11111111-1111-4111-8111-111111111111/photo.png',
        captionKo: '사진',
        captionEn: 'Photo',
        href: null,
      },
    ],
  };
  const prisma = {
    article: { updateMany: vi.fn().mockResolvedValue({ count: 1 }) },
    articleImage: { update: vi.fn().mockResolvedValue({}) },
    $transaction: vi.fn(),
  };
  prisma.$transaction.mockImplementation(async (callback) => callback(prisma));
  const articles = { findOne: vi.fn().mockResolvedValue(article) };
  const service = new ReviewService(
    prisma as unknown as PrismaService,
    articles as unknown as ArticlesService,
  );
  const input = Object.assign(new ApproveArticleDto(), {
    expectedUpdatedAt: article.updatedAt,
  });
  return { article, prisma, articles, service, input };
}

describe('article review', () => {
  it('saves edits and partial checklist as an unapproved draft', async () => {
    const { service, article, prisma, input } = setup();
    input.blocks = [{ id: 'body', textEn: 'Draft body' }];
    input.reviewChecks = ['text:title'];
    await service.saveDraft(article.id, input);
    expect(prisma.article.updateMany.mock.calls[0][0].data).toMatchObject({
      status: 'IN_REVIEW',
      contentVersion: 2,
      reviewedVersion: null,
      reviewedAt: null,
      reviewChecks: ['text:title'],
    });
  });
  it('removes checks for changed content when a draft omits an explicit checklist', async () => {
    const { service, article, prisma, input } = setup();
    article.reviewChecks = ['text:title', 'text:body', 'image:photo'];
    input.blocks = [{ id: 'body', textEn: 'Draft body' }];
    await service.saveDraft(article.id, input);
    expect(
      prisma.article.updateMany.mock.calls[0][0].data.reviewChecks,
    ).toEqual(['text:title', 'image:photo']);
  });
  it('does not approve an explicitly incomplete checklist', async () => {
    const { service, article, prisma, input } = setup();
    input.reviewChecks = ['text:title'];
    await expect(service.approve(article.id, input)).rejects.toMatchObject({
      response: { code: 'REVIEW_INCOMPLETE' },
    });
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });
  it('does not save checklist IDs belonging to a different article', async () => {
    const { service, article, input } = setup();
    input.reviewChecks = ['text:other'];
    await expect(service.saveDraft(article.id, input)).rejects.toMatchObject({
      response: { code: 'REVIEW_CHECK_INVALID' },
    });
  });
  it('approves after every text and image is explicitly checked', async () => {
    const { service, article, prisma, input } = setup();
    input.reviewChecks = ['text:title', 'text:body', 'image:photo'];
    await service.approve(article.id, input);
    expect(prisma.article.updateMany.mock.calls[0][0].data).toMatchObject({
      status: 'APPROVED',
      reviewChecks: input.reviewChecks,
    });
  });
  it('approves the displayed version and records approval metadata without changing source content', async () => {
    const { service, article, prisma, input } = setup();
    await service.approve(article.id, input);
    expect(prisma.article.updateMany).toHaveBeenCalledWith({
      where: {
        id: article.id,
        status: 'IN_REVIEW',
        updatedAt: new Date(article.updatedAt),
      },
      data: expect.objectContaining({
        contentBlocks: article.contentBlocks,
        status: 'APPROVED',
        contentVersion: 1,
        reviewedVersion: 1,
        reviewedAt: expect.any(Date),
      }),
    });
    expect(prisma.articleImage.update).not.toHaveBeenCalled();
  });
  it('saves text and caption edits in the approval transaction, preserving IDs, source and order', async () => {
    const { service, article, prisma, input } = setup();
    input.blocks = [
      { id: 'title', textEn: 'Edited title' },
      { id: 'body', textEn: 'Line one\nLine two' },
    ];
    input.captions = [{ imageId: 'photo', captionEn: 'Edited photo' }];
    await service.approve(article.id, input);
    expect(prisma.article.updateMany.mock.calls[0][0].data).toMatchObject({
      contentBlocks: [
        { ...article.contentBlocks[0], textEn: 'Edited title' },
        article.contentBlocks[1],
        { ...article.contentBlocks[2], textEn: 'Line one\nLine two' },
      ],
      contentVersion: 2,
      reviewedVersion: 2,
    });
    expect(prisma.articleImage.update).toHaveBeenCalledWith({
      where: { articleId_id: { articleId: article.id, id: 'photo' } },
      data: { captionEn: 'Edited photo' },
    });
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
  });
  it('does not save captions if a concurrent approval or retranslation wins the lock', async () => {
    const { service, article, prisma, input } = setup();
    input.captions = [{ imageId: 'photo', captionEn: 'Changed' }];
    prisma.article.updateMany.mockResolvedValueOnce({ count: 0 });
    await expect(service.approve(article.id, input)).rejects.toMatchObject({
      response: { code: 'ARTICLE_CHANGED' },
    });
    expect(prisma.articleImage.update).not.toHaveBeenCalled();
  });
  it('rejects stale approval without writing anything', async () => {
    const { service, article, prisma, input } = setup();
    input.expectedUpdatedAt = '2020-01-01T00:00:00Z';
    await expect(service.approve(article.id, input)).rejects.toMatchObject({
      response: { code: 'ARTICLE_CHANGED' },
    });
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });
  it.each([
    'COLLECTED',
    'TRANSLATING',
    'APPROVED',
    'PUBLISHING',
    'PUBLISHED',
    'UPLOAD_FAILED',
    'UPLOAD_UNKNOWN',
  ] as const)('rejects approval in %s state', async (status) => {
    const { service, article, prisma, input } = setup();
    article.status = status;
    await expect(service.approve(article.id, input)).rejects.toMatchObject({
      response: { code: 'ARTICLE_NOT_REVIEWABLE' },
    });
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });
  it('allows reviewing a complete translation preserved after a failed retranslation', async () => {
    const { service, article, input } = setup();
    article.status = 'TRANSLATION_FAILED';
    await expect(service.approve(article.id, input)).resolves.toBe(article);
  });
  it.each(['text', 'caption'] as const)(
    'rejects missing %s translation before approval',
    async (field) => {
      const { service, article, prisma, input } = setup();
      if (field === 'text' && article.contentBlocks[0].type !== 'image')
        article.contentBlocks[0].textEn = null;
      if (field === 'caption')
        input.captions = [{ imageId: 'photo', captionEn: '' }];
      await expect(service.approve(article.id, input)).rejects.toMatchObject({
        response: { code: 'ARTICLE_NOT_READY_TO_PUBLISH' },
      });
      expect(prisma.$transaction).not.toHaveBeenCalled();
    },
  );
  it('rejects edits to unrelated blocks and images', async () => {
    const { service, article, input } = setup();
    input.blocks = [{ id: 'other', textEn: 'Changed' }];
    await expect(service.approve(article.id, input)).rejects.toMatchObject({
      response: { code: 'REVIEW_EDIT_INVALID' },
    });
    input.blocks = [];
    input.captions = [{ imageId: 'other', captionEn: 'Changed' }];
    await expect(service.approve(article.id, input)).rejects.toMatchObject({
      response: { code: 'REVIEW_EDIT_INVALID' },
    });
  });
  it('preserves a missing article error', async () => {
    const { service, articles, input } = setup();
    articles.findOne.mockRejectedValue(new NotFoundException());
    await expect(service.approve('missing', input)).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });
  it.each([
    {},
    { expectedUpdatedAt: null },
    { expectedUpdatedAt: '2026-12-01' },
    { blocks: null },
    { captions: null },
    { status: 'APPROVED' },
    { blocks: [{ id: 'body', textEn: ' ' }] },
    { blocks: [{ id: 'body', textEn: 'A', textKo: 'Changed source' }] },
    {
      blocks: [
        { id: 'body', textEn: 'A' },
        { id: 'body', textEn: 'B' },
      ],
    },
    { captions: [{ imageId: 'photo', captionEn: null }] },
  ])('validates malformed approval payload %j', async (payload) => {
    const value = plainToInstance(ApproveArticleDto, {
      expectedUpdatedAt: '2026-12-01T00:00:00Z',
      ...payload,
    });
    if (Object.keys(payload).length === 0)
      delete (value as Partial<ApproveArticleDto>).expectedUpdatedAt;
    expect(
      (await validate(value, { whitelist: true, forbidNonWhitelisted: true }))
        .length,
    ).toBeGreaterThan(0);
  });
});
