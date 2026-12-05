import { NotFoundException } from '@nestjs/common';
import type { ArticleResponse } from '../articles/article.types.js';
import type { ArticlesService } from '../articles/articles.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { PublicationFiles } from '../publication/publication-files.service.js';
import { ReviewService } from './review.service.js';
import { ApproveArticleDto } from './dto/approve-article.dto.js';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { nameSpans } from './entity-operations.js';
import {
  toReviewEntities,
  toReviewIssues,
} from '../articles/validation/review-issues.validator.js';

function setup() {
  const article: ArticleResponse = {
    id: '11111111-1111-4111-8111-111111111111',
    sourceUrl: 'https://www.sogang.ac.kr/ko/detail/1',
    status: 'IN_REVIEW',
    authorName: null,
    publishedAt: '2026-12-01T00:00:00.000Z',
    category: 'NEWS',
    publishedUrl: null,
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
    contentVersion: 1,
    reviewedVersion: null,
    reviewedAt: null,
    translationInstructions: null,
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
  const articles = {
    findOne: vi.fn().mockResolvedValue(article),
    storedReviewIssueIds: vi.fn().mockResolvedValue(new Set<string>()),
  };
  const files = {
    read: vi
      .fn()
      .mockResolvedValue({ bytes: new Uint8Array(), mime: 'image/png' }),
  };
  const service = new ReviewService(
    prisma as unknown as PrismaService,
    articles as unknown as ArticlesService,
    files as unknown as PublicationFiles,
  );
  const input = Object.assign(new ApproveArticleDto(), {
    expectedUpdatedAt: article.updatedAt,
  });
  return { article, prisma, articles, service, input, files };
}

describe('article review', () => {
  it.each([
    ['missing date', null, 'NEWS', 'SOURCE_PUBLICATION_DATE_MISSING'],
    [
      'future date',
      '2999-01-01T00:00:00Z',
      'NEWS',
      'SOURCE_PUBLICATION_DATE_FUTURE',
    ],
    ['invalid date', 'invalid', 'NEWS', 'SOURCE_PUBLICATION_DATE_INVALID'],
    [
      'missing category',
      '2026-12-01T00:00:00Z',
      'UNKNOWN',
      'ARTICLE_CATEGORY_MISSING',
    ],
  ])(
    'keeps %s in the approval checklist before any write',
    async (_, date, category, code) => {
      const { service, article, prisma, input } = setup();
      article.publishedAt = date;
      article.category = category as ArticleResponse['category'];
      await expect(service.approve(article.id, input)).rejects.toMatchObject({
        response: {
          code,
          checks: expect.arrayContaining([
            expect.objectContaining({ code, resolved: false }),
          ]),
        },
      });
      expect(prisma.$transaction).not.toHaveBeenCalled();
    },
  );
  it('returns every blocking condition together and preserves the unapproved draft', async () => {
    const { service, article, prisma, input } = setup();
    article.publishedAt = null;
    article.category = 'UNKNOWN';
    input.captions = [{ imageId: 'photo', captionEn: '' }];
    await expect(service.approve(article.id, input)).rejects.toMatchObject({
      response: {
        checks: expect.arrayContaining([
          expect.objectContaining({ id: 'category' }),
          expect.objectContaining({ id: 'source-date' }),
          expect.objectContaining({ id: 'caption:photo' }),
        ]),
      },
    });
    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(article.images[0].captionEn).toBe('Photo');
  });
  it('validates local images before approval and reports their exact location', async () => {
    const { service, article, files, prisma, input } = setup();
    files.read.mockRejectedValue(new Error('unavailable'));
    await expect(service.approve(article.id, input)).rejects.toMatchObject({
      response: {
        code: 'PUBLICATION_IMAGE_UNAVAILABLE',
        checks: [expect.objectContaining({ key: 'image:photo' })],
      },
    });
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });
  it('allows saving an incomplete draft while keeping it unapproved', async () => {
    const { service, article, files, prisma, input } = setup();
    article.publishedAt = null;
    await service.saveDraft(article.id, input);
    expect(prisma.article.updateMany.mock.calls[0][0].data.status).toBe(
      'NEEDS_CONFIRMATION',
    );
    expect(files.read).not.toHaveBeenCalled();
  });
  function withEntity() {
    const context = setup();
    const { article } = context;
    if (article.contentBlocks[0].type !== 'image')
      article.contentBlocks[0].textEn = 'Hong wins';
    if (article.contentBlocks[2].type !== 'image')
      article.contentBlocks[2].textEn = 'Hong met Hong.';
    article.images[0].captionEn = 'Hong at work.';
    const id = '22222222-2222-4222-8222-222222222222';
    article.reviewEntities = [
      {
        id,
        identity: 'hong',
        source: '홍길동',
        kind: 'person',
        canonicalEn: null,
        confirmed: false,
        occurrences: [
          { key: 'text:title', text: 'Hong', role: 'name', start: 0, end: 4 },
          ...nameSpans('Hong met Hong.', 'Hong').map((span) => ({
            ...span,
            key: 'text:body',
            text: 'Hong',
            role: 'name' as const,
          })),
          { key: 'image:photo', text: 'Hong', role: 'name', start: 0, end: 4 },
        ],
      },
    ];
    article.reviewIssues = [
      {
        id,
        key: 'text:title',
        keys: ['text:title', 'text:body', 'image:photo'],
        entityId: id,
        reason: '명칭 확인',
        resolved: false,
      },
    ];
    return { ...context, entityId: id };
  }
  it('authoritatively propagates a name-only request to every block and caption in one transaction', async () => {
    const { service, article, prisma, input, entityId } = withEntity();
    input.entityEdits = [{ id: entityId, textEn: 'Gildong Hong' }];
    await service.saveDraft(article.id, input);
    const saved = prisma.article.updateMany.mock.calls[0][0].data;
    expect(saved.contentBlocks[0].textEn).toBe('Gildong Hong wins');
    expect(saved.contentBlocks[2].textEn).toBe(
      'Gildong Hong met Gildong Hong.',
    );
    expect(prisma.articleImage.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: { captionEn: 'Gildong Hong at work.' } }),
    );
    expect(toReviewEntities(saved.reviewIssues)[0].canonicalEn).toBe(
      'Gildong Hong',
    );
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
  });
  it('accepts the full edited text payload together with its canonical name update', async () => {
    const { service, article, prisma, input, entityId } = withEntity();
    input.entityEdits = [{ id: entityId, textEn: 'Gildong Hong' }];
    input.blocks = [
      { id: 'title', textEn: 'Gildong Hong wins' },
      { id: 'body', textEn: 'Gildong Hong met Gildong Hong.' },
    ];
    input.captions = [{ imageId: 'photo', captionEn: 'Gildong Hong at work.' }];
    input.resolvedIssues = [entityId];
    await service.approve(article.id, input);
    expect(prisma.article.updateMany.mock.calls[0][0].data.status).toBe(
      'APPROVED',
    );
  });
  it('propagates a direct paragraph name edit even without entityEdits', async () => {
    const { service, article, prisma, input } = withEntity();
    input.blocks = [{ id: 'title', textEn: 'Gildong Hong wins' }];
    await service.saveDraft(article.id, input);
    expect(
      prisma.article.updateMany.mock.calls[0][0].data.contentBlocks[2].textEn,
    ).toBe('Gildong Hong met Gildong Hong.');
    expect(prisma.articleImage.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: { captionEn: 'Gildong Hong at work.' } }),
    );
  });
  it('does not approve a confirmed spelling mismatch even when all issues are checked', async () => {
    const { service, article, prisma, input, entityId } = withEntity();
    article.reviewEntities![0].canonicalEn = 'Gildong Hong';
    input.resolvedIssues = [entityId];
    await expect(service.approve(article.id, input)).rejects.toMatchObject({
      response: { code: 'REVIEW_ENTITY_INCONSISTENT' },
    });
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });
  it('reopens affected stored checks when edited text is sent without a new confirmation list', async () => {
    const { service, article, prisma, input } = withEntity();
    article.reviewIssues[0].resolved = true;
    input.blocks = [{ id: 'title', textEn: 'News: Hong wins' }];
    await service.saveDraft(article.id, input);
    expect(
      toReviewIssues(
        prisma.article.updateMany.mock.calls[0][0].data.reviewIssues,
      )[0].resolved,
    ).toBe(false);
  });
  it('rejects entity edits belonging to another article', async () => {
    const { service, article, prisma, input } = withEntity();
    input.entityEdits = [
      { id: '33333333-3333-4333-8333-333333333333', textEn: 'Other' },
    ];
    await expect(service.saveDraft(article.id, input)).rejects.toMatchObject({
      response: { code: 'REVIEW_ENTITY_INVALID' },
    });
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });
  it('saves edits as an unapproved draft', async () => {
    const { service, article, prisma, input } = setup();
    input.blocks = [{ id: 'body', textEn: 'Draft body' }];
    await service.saveDraft(article.id, input);
    expect(prisma.article.updateMany.mock.calls[0][0].data).toMatchObject({
      status: 'IN_REVIEW',
      contentVersion: 2,
      reviewedVersion: null,
      reviewedAt: null,
    });
  });
  describe('review issues', () => {
    const first = '22222222-2222-4222-8222-222222222222';
    const second = '33333333-3333-4333-8333-333333333333';
    function withIssues() {
      const context = setup();
      context.article.status = 'NEEDS_CONFIRMATION';
      context.article.reviewIssues = [
        { id: first, key: 'text:title', reason: '이름 확인', resolved: false },
        {
          id: second,
          key: 'image:photo',
          reason: '직위 확인',
          resolved: false,
        },
      ];
      return context;
    }
    it('saves resolved issues and stays NEEDS_CONFIRMATION while some remain', async () => {
      const { service, article, prisma, input } = withIssues();
      input.resolvedIssues = [first];
      await service.saveDraft(article.id, input);
      expect(prisma.article.updateMany.mock.calls[0][0]).toMatchObject({
        where: { status: 'NEEDS_CONFIRMATION' },
        data: {
          status: 'NEEDS_CONFIRMATION',
          reviewIssues: [
            { id: first, resolved: true },
            { id: second, resolved: false },
          ],
        },
      });
    });
    it('returns to IN_REVIEW when every issue is resolved', async () => {
      const { service, article, prisma, input } = withIssues();
      input.resolvedIssues = [first, second];
      await service.saveDraft(article.id, input);
      expect(prisma.article.updateMany.mock.calls[0][0].data.status).toBe(
        'IN_REVIEW',
      );
    });
    it('keeps the stored state when resolvedIssues is omitted', async () => {
      const { service, article, prisma, input } = withIssues();
      article.reviewIssues[0].resolved = true;
      await service.saveDraft(article.id, input);
      expect(
        prisma.article.updateMany.mock.calls[0][0].data.reviewIssues,
      ).toMatchObject([{ resolved: true }, { resolved: false }]);
    });
    it('does not approve while an issue is unresolved', async () => {
      const { service, article, prisma, input } = withIssues();
      input.resolvedIssues = [first];
      await expect(service.approve(article.id, input)).rejects.toMatchObject({
        response: { code: 'REVIEW_ISSUES_UNRESOLVED' },
      });
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });
    it('approves once every issue is resolved', async () => {
      const { service, article, prisma, input } = withIssues();
      input.resolvedIssues = [first, second];
      await service.approve(article.id, input);
      expect(prisma.article.updateMany.mock.calls[0][0].data.status).toBe(
        'APPROVED',
      );
    });
    it('rejects issue IDs that belong to a different article', async () => {
      const { service, article, input } = withIssues();
      input.resolvedIssues = ['44444444-4444-4444-8444-444444444444'];
      await expect(service.saveDraft(article.id, input)).rejects.toMatchObject({
        response: { code: 'REVIEW_ISSUE_INVALID' },
      });
    });
    it('accepts retired checks from an already open tab without resolving active checks', async () => {
      const { service, article, articles, prisma, input } = withIssues();
      const retired = '44444444-4444-4444-8444-444444444444';
      articles.storedReviewIssueIds.mockResolvedValue(
        new Set([first, second, retired]),
      );
      input.resolvedIssues = [first, retired];
      await service.saveDraft(article.id, input);
      expect(articles.storedReviewIssueIds).toHaveBeenCalledWith(article.id);
      expect(
        toReviewIssues(
          prisma.article.updateMany.mock.calls[0][0].data.reviewIssues,
        ),
      ).toMatchObject([
        { id: first, resolved: true },
        { id: second, resolved: false },
      ]);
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
    { resolvedIssues: ['not-an-issue-id'] },
    { resolvedIssues: 'all' },
    { entityEdits: null },
    { entityEdits: [{ id: 'not-an-id', textEn: 'Name' }] },
    {
      entityEdits: [
        { id: '22222222-2222-4222-8222-222222222222', textEn: ' ' },
      ],
    },
    // 예전 블록별 체크 목록은 더 이상 받지 않는다
    { reviewChecks: ['text:title'] },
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
