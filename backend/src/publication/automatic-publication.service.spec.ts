import { BadGatewayException, ConflictException } from '@nestjs/common';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { ArticlesService } from '../articles/articles.service.js';
import type { TranslationService } from '../translation/translation.service.js';
import type { PublicationService } from './publication.service.js';
import type { ArticleResponse } from '../articles/article.types.js';
import { AutomaticPublicationService } from './automatic-publication.service.js';
import type { TranslationSettingsService } from '../translation/translation-settings.service.js';

function setup() {
  const stamp = new Date('2026-12-01T00:00:00Z');
  const item = {
    id: 'job',
    batchId: 'batch',
    articleId: 'article',
    expectedUpdatedAt: stamp,
    contentVersion: 1,
  };
  const article = {
    id: 'article',
    status: 'COLLECTED',
    updatedAt: stamp.toISOString(),
    contentBlocks: [
      { id: 'title', type: 'title', textKo: '제목', textEn: null },
    ],
    images: [],
  } as unknown as ArticleResponse;
  const prisma = {
    automaticPublicationItem: {
      findMany: vi.fn().mockResolvedValue([]),
      findFirst: vi.fn().mockResolvedValue(item),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    automaticPublicationBatch: {
      findUnique: vi.fn().mockResolvedValue(null),
      create: vi.fn().mockResolvedValue({}),
    },
    article: {
      findMany: vi
        .fn()
        .mockResolvedValue([
          { id: 'article', updatedAt: stamp, contentVersion: 1 },
        ]),
    },
  };
  const articles = {
    findOne: vi.fn().mockResolvedValue(article),
    summariesByIds: vi.fn().mockResolvedValue([]),
  };
  const translation = {
    translateArticle: vi.fn().mockResolvedValue({
      ...article,
      status: 'NEEDS_CONFIRMATION',
      updatedAt: '2026-12-01T00:01:00Z',
    }),
  };
  const publication = {
    assertEnabled: vi.fn(),
    start: vi.fn().mockResolvedValue({ state: 'QUEUED' }),
  };
  const service = new AutomaticPublicationService(
    prisma as unknown as PrismaService,
    articles as unknown as ArticlesService,
    translation as unknown as TranslationService,
    publication as unknown as PublicationService,
    {
      forJob: vi.fn().mockResolvedValue(undefined),
    } as unknown as TranslationSettingsService,
  );
  return { service, prisma, articles, translation, publication, article, item };
}

describe('automatic translation and publication', () => {
  it('does not start paid translation when publishing has been disabled', async () => {
    const { service, publication, translation, prisma } = setup();
    publication.assertEnabled.mockImplementation(() => {
      throw new Error('disabled');
    });
    await service.tick();
    expect(translation.translateArticle).not.toHaveBeenCalled();
    expect(prisma.automaticPublicationItem.updateMany).not.toHaveBeenCalled();
  });
  it('translates and requests skipped-review publication without approving or resolving checks', async () => {
    const { service, prisma, translation, publication } = setup();
    await service.tick();
    expect(translation.translateArticle).toHaveBeenCalledWith(
      'article',
      {
        expectedUpdatedAt: '2026-12-01T00:00:00.000Z',
      },
      undefined,
    );
    expect(publication.start).toHaveBeenCalledWith('article', {
      reviewMode: 'SKIPPED',
      expectedUpdatedAt: '2026-12-01T00:01:00Z',
    });
    expect(prisma.automaticPublicationItem.updateMany).toHaveBeenLastCalledWith(
      expect.objectContaining({
        data: { state: 'PUBLISHING', owner: null, leaseUntil: null },
      }),
    );
  });
  it('uses an existing translation without another paid request', async () => {
    const { service, article, translation, publication } = setup();
    article.status = 'NEEDS_CONFIRMATION';
    if (article.contentBlocks[0].type !== 'image')
      article.contentBlocks[0].textEn = 'Existing translation';
    await service.tick();
    expect(translation.translateArticle).not.toHaveBeenCalled();
    expect(publication.start).toHaveBeenCalled();
  });
  it('does not publish a failed translation and records a per-article error', async () => {
    const { service, prisma, translation, publication } = setup();
    translation.translateArticle.mockRejectedValue(
      new BadGatewayException({ code: 'LLM_FAILED', message: '번역 실패' }),
    );
    await service.tick();
    expect(publication.start).not.toHaveBeenCalled();
    expect(prisma.automaticPublicationItem.updateMany).toHaveBeenLastCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          state: 'FAILED',
          errorCode: 'LLM_FAILED',
        }),
      }),
    );
  });
  it('preserves user edits made while an article was queued', async () => {
    const { service, article, translation, publication } = setup();
    article.updatedAt = '2026-12-01T01:00:00Z';
    await service.tick();
    expect(translation.translateArticle).not.toHaveBeenCalled();
    expect(publication.start).not.toHaveBeenCalled();
  });
  it('does not publish after losing worker ownership', async () => {
    const { service, prisma, publication } = setup();
    prisma.automaticPublicationItem.updateMany
      .mockResolvedValueOnce({ count: 1 })
      .mockResolvedValueOnce({ count: 0 });
    await service.tick();
    expect(publication.start).not.toHaveBeenCalled();
  });
  it('keeps unknown WordPress results distinct from known failures', async () => {
    const { service, prisma, publication } = setup();
    publication.start.mockRejectedValue(
      new ConflictException({
        code: 'PUBLICATION_RESULT_UNKNOWN',
        message: '게시 결과 확인 필요',
      }),
    );
    await service.tick();
    expect(prisma.automaticPublicationItem.updateMany).toHaveBeenLastCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ state: 'UNKNOWN' }),
      }),
    );
  });
  it('returns an accepted request on retry without recreating work', async () => {
    const { service, prisma } = setup();
    prisma.automaticPublicationBatch.findUnique.mockResolvedValue({
      id: 'batch',
      createdAt: new Date(),
      items: [],
    });
    await service.create({ requestId: 'batch', articleIds: [] });
    expect(prisma.automaticPublicationBatch.create).not.toHaveBeenCalled();
  });
  it('rejects changing the article list of an accepted request', async () => {
    const { service, prisma } = setup();
    prisma.automaticPublicationBatch.findUnique.mockResolvedValue({
      id: 'batch',
      items: [{ articleId: 'other' }],
    });
    await expect(
      service.create({ requestId: 'batch', articleIds: ['article'] }),
    ).rejects.toMatchObject({
      response: { code: 'AUTOMATIC_REQUEST_CHANGED' },
    });
  });
});
