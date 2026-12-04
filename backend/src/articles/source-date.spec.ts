import { ConfigService } from '@nestjs/config';
import { ArticlesService } from './articles.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { ArticleResponse } from './article.types.js';

function setup() {
  const article = {
    id: '11111111-1111-4111-8111-111111111111',
    status: 'APPROVED',
    updatedAt: '2026-12-01T00:00:00Z',
    publishedAt: null,
    contentBlocks: [
      { type: 'title', id: 'title', textKo: '원문', textEn: 'English' },
    ],
    reviewIssues: [],
  } as unknown as ArticleResponse;
  const prisma = {
    article: { updateMany: vi.fn().mockResolvedValue({ count: 1 }) },
    publication: { findUnique: vi.fn().mockResolvedValue(null) },
  };
  const service = new ArticlesService(
    prisma as unknown as PrismaService,
    new ConfigService({ PUBLIC_BASE_URL: 'http://127.0.0.1:3000' }),
  );
  vi.spyOn(service, 'findOne').mockResolvedValue(article);
  return {
    article,
    prisma,
    service,
    input: {
      publishedAt: '2026-11-20T15:30:00Z',
      expectedUpdatedAt: article.updatedAt,
    },
  };
}
describe('source publication date correction', () => {
  it('invalidates approval without changing translated content', async () => {
    const { service, article, prisma, input } = setup();
    await service.updateSourceDate(article.id, input);
    const data = prisma.article.updateMany.mock.calls[0][0].data;
    expect(data).toMatchObject({
      publishedAt: new Date(input.publishedAt),
      status: 'IN_REVIEW',
      contentVersion: { increment: 1 },
      reviewedAt: null,
      reviewedVersion: null,
    });
    expect(data).not.toHaveProperty('contentBlocks');
  });
  it('rejects stale changes and active remote publication jobs', async () => {
    const { service, article, prisma, input } = setup();
    await expect(
      service.updateSourceDate(article.id, {
        ...input,
        expectedUpdatedAt: '2020-01-01T00:00:00Z',
      }),
    ).rejects.toMatchObject({ response: { code: 'ARTICLE_CHANGED' } });
    prisma.publication.findUnique.mockResolvedValue({ state: 'UNKNOWN' });
    await expect(
      service.updateSourceDate(article.id, input),
    ).rejects.toMatchObject({
      response: { code: 'PUBLICATION_CONTENT_CHANGED' },
    });
    expect(prisma.article.updateMany).not.toHaveBeenCalled();
  });
});
