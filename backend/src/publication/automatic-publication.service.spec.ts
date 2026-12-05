import {
  BadGatewayException,
  ConflictException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { createHash } from 'node:crypto';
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
    contentVersion: 1,
    contentBlocks: [
      { id: 'title', type: 'title', textKo: '제목', textEn: null },
    ],
    images: [],
  } as unknown as ArticleResponse;
  // The worker's next QUEUED item, and by default no paused item in its batch.
  let paused: { errorCode: string; errorMessage: string } | null = null;
  const prisma = {
    automaticPublicationItem: {
      findMany: vi.fn().mockResolvedValue([]),
      findFirst: vi.fn(({ where }: { where: { state: string } }) =>
        Promise.resolve(
          where.state === 'QUEUED'
            ? item
            : where.state === 'WAITING_CREDENTIALS'
              ? paused
              : null,
        ),
      ),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      count: vi.fn(({ where }: { where: { state: string } }) =>
        Promise.resolve(where.state === 'WAITING_CREDENTIALS' ? 2 : 0),
      ),
    },
    automaticPublicationBatch: {
      findUnique: vi.fn().mockResolvedValue(null),
      create: vi.fn().mockResolvedValue({}),
      update: vi.fn().mockResolvedValue({}),
    },
    $transaction: vi.fn(async (work: (tx: unknown) => unknown) => work(prisma)),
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
  const settings = {
    forJob: vi.fn().mockResolvedValue(undefined),
    resolve: vi.fn().mockResolvedValue({
      credentialId: 'credential-2',
      provider: 'gemini',
      model: 'gemini-4-hydrogen',
      apiKey: 'private-fixture-key',
    }),
  };
  const service = new AutomaticPublicationService(
    prisma as unknown as PrismaService,
    articles as unknown as ArticlesService,
    translation as unknown as TranslationService,
    publication as unknown as PublicationService,
    settings as unknown as TranslationSettingsService,
  );
  return {
    service,
    prisma,
    articles,
    translation,
    publication,
    settings,
    article,
    item,
    stamp,
    pause: (value: { errorCode: string; errorMessage: string }) => {
      paused = value;
    },
  };
}
const batchView = {
  id: 'batch',
  createdAt: new Date('2026-12-01T00:00:00Z'),
  items: [],
};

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

describe('automatic publication waiting for API credentials', () => {
  const token = '00000000-0000-4000-8000-000000000001';
  const expired = () =>
    new ServiceUnavailableException({
      code: 'TRANSLATION_CREDENTIAL_EXPIRED',
      message: '번역 API 연결이 만료되었습니다.',
    });

  it('pauses only the failing item, not the rest of the batch', async () => {
    const { service, prisma, translation, publication, stamp } = setup();
    translation.translateArticle.mockRejectedValue(expired());
    await service.tick();
    expect(publication.start).not.toHaveBeenCalled();
    expect(prisma.automaticPublicationItem.updateMany).toHaveBeenLastCalledWith(
      {
        where: { id: 'job', owner: expect.any(String), state: 'RUNNING' },
        data: expect.objectContaining({
          state: 'WAITING_CREDENTIALS',
          errorCode: 'TRANSLATION_CREDENTIAL_EXPIRED',
          expectedUpdatedAt: stamp,
        }),
      },
    );
    expect(prisma.automaticPublicationItem.updateMany).not.toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ state: 'QUEUED', batchId: 'batch' }),
      }),
    );
  });

  it('holds a later untranslated article without another API request once the batch is paused', async () => {
    const { service, prisma, settings, translation, publication, pause } =
      setup();
    pause({ errorCode: 'TRANSLATION_INVALID_KEY', errorMessage: '키 오류' });
    await service.tick();
    expect(settings.forJob).not.toHaveBeenCalled();
    expect(translation.translateArticle).not.toHaveBeenCalled();
    expect(publication.start).not.toHaveBeenCalled();
    expect(prisma.automaticPublicationItem.updateMany).toHaveBeenLastCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          state: 'WAITING_CREDENTIALS',
          errorCode: 'TRANSLATION_INVALID_KEY',
        }),
      }),
    );
  });

  it('keeps publishing already translated articles while the batch is paused', async () => {
    const { service, article, translation, publication, pause } = setup();
    pause({ errorCode: 'TRANSLATION_INVALID_KEY', errorMessage: '키 오류' });
    article.status = 'NEEDS_CONFIRMATION';
    if (article.contentBlocks[0].type !== 'image')
      article.contentBlocks[0].textEn = 'Existing translation';
    await service.tick();
    expect(translation.translateArticle).not.toHaveBeenCalled();
    expect(publication.start).toHaveBeenCalled();
  });

  it('resumes an account job with its connected key', async () => {
    const { service, prisma, settings } = setup();
    prisma.automaticPublicationBatch.findUnique.mockResolvedValue({
      ...batchView,
      sessionId: 'the-browser-that-started-it',
    });
    await service.resume('batch', token);
    expect(settings.resolve).toHaveBeenCalledWith(token);
    expect(prisma.automaticPublicationBatch.update).toHaveBeenCalledWith({
      where: { id: 'batch' },
      data: {
        sessionId: createHash('sha256')
          .update(`account:${token}`)
          .digest('hex'),
        credentialId: 'credential-2',
        translationProvider: 'gemini',
        translationModel: 'gemini-4-hydrogen',
      },
    });
    expect(prisma.automaticPublicationItem.updateMany).toHaveBeenCalledWith({
      where: { batchId: 'batch', state: 'WAITING_CREDENTIALS' },
      data: { state: 'QUEUED', errorCode: null, errorMessage: null },
    });
  });

  it('cancels queued and waiting items so the articles can be queued again', async () => {
    const { service, prisma } = setup();
    prisma.automaticPublicationBatch.findUnique.mockResolvedValue(batchView);
    await service.cancel('batch');
    expect(prisma.automaticPublicationItem.updateMany).toHaveBeenCalledWith({
      where: {
        batchId: 'batch',
        state: { in: ['QUEUED', 'WAITING_CREDENTIALS'] },
      },
      data: expect.objectContaining({
        state: 'FAILED',
        errorCode: 'AUTOMATIC_PUBLICATION_CANCELLED',
      }),
    });
  });

  it('reports a missing batch when cancelling', async () => {
    const { service } = setup();
    await expect(service.cancel('missing')).rejects.toMatchObject({
      response: { code: 'AUTOMATIC_PUBLICATION_NOT_FOUND' },
    });
  });

  it.each([
    ['whitespace-only English text', '  ', true],
    ['a complete translation', 'Title', false],
  ])(
    'applies the worker rule when deciding whether a key is needed (%s)',
    async (_case, textEn, needsKey) => {
      const { service, prisma, settings, stamp } = setup();
      prisma.automaticPublicationBatch.findUnique
        .mockResolvedValueOnce(null)
        .mockResolvedValue(batchView);
      prisma.article.findMany.mockResolvedValue([
        {
          id: 'article',
          status: 'NEEDS_CONFIRMATION',
          updatedAt: stamp,
          contentVersion: 1,
          contentBlocks: [
            { id: 'title', type: 'title', textKo: '제목', textEn },
          ],
          images: [],
        },
      ]);
      await service.create(
        { requestId: 'batch', articleIds: ['article'] },
        token,
      );
      expect(settings.resolve).toHaveBeenCalledTimes(needsKey ? 1 : 0);
    },
  );
});
