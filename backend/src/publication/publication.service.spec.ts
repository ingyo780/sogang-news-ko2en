import { ConfigService } from '@nestjs/config';
import type { Publication } from '../generated/prisma/client.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { PublicationService } from './publication.service.js';
import type { PublicationFiles } from './publication-files.service.js';
import { WordPressError } from './wordpress.client.js';
import type { WordPressClient } from './wordpress.client.js';
import type { PublicationSnapshot } from './publication.types.js';

function setup(enabled = true) {
  const snapshot: PublicationSnapshot = {
    category: 'NEWS',
    wordpressCategoryId: 3,
    title: 'English title',
    sourceUrl: 'https://www.sogang.ac.kr/ko/detail/123',
    sourceRegisteredAt: '2026-11-20T15:30:00.000Z',
    blocks: [
      { type: 'image', imageId: 'one' },
      { type: 'image', imageId: 'two' },
    ],
    images: [
      { id: 'one', filename: 'one.png', caption: null, href: null },
      { id: 'two', filename: 'two.png', caption: null, href: null },
    ],
  };
  const job = {
    articleId: '11111111-1111-4111-8111-111111111111',
    targetUrl: 'http://localhost:8080',
    state: 'QUEUED',
    phase: 'QUEUED',
    snapshot,
    media: {},
    postId: null,
    pendingImageId: null,
    owner: null,
    leaseUntil: null,
    attempts: 0,
    errorCode: null,
    errorMessage: null,
    publishedUrl: null,
    publishedAt: null,
  } as unknown as Publication;
  const publication = {
    findUnique: vi.fn(async () => structuredClone(job)),
    findMany: vi.fn(async () => []),
    findFirst: vi.fn(async () =>
      job.state === 'QUEUED' ? structuredClone(job) : null,
    ),
    updateMany: vi.fn(
      async ({
        where,
        data,
      }: {
        where: { state?: string; owner?: string };
        data: Record<string, unknown>;
      }) => {
        if (where.state && where.state !== job.state) return { count: 0 };
        if (where.owner && where.owner !== job.owner) return { count: 0 };
        const row = job as unknown as Record<string, unknown>;
        for (const [key, value] of Object.entries(data)) {
          row[key] =
            key === 'attempts'
              ? job.attempts + (value as { increment: number }).increment
              : value;
        }
        return { count: 1 };
      },
    ),
  };
  const prisma = {
    publication,
    article: { updateMany: vi.fn(async () => ({ count: 1 })) },
    $transaction: vi.fn(),
  };
  prisma.$transaction.mockImplementation(
    async (callback: (value: typeof prisma) => Promise<unknown>) =>
      callback(prisma),
  );
  const wordpress = {
    baseUrl: 'http://localhost:8080',
    createDraft: vi.fn(async () => ({
      id: 100,
      link: 'http://localhost:8080/?p=100',
      status: 'draft',
    })),
    uploadImage: vi.fn(),
    updatePost: vi.fn(async (_id: number, fields: { status: string }) => ({
      id: 100,
      link: 'http://localhost:8080/?p=100',
      status: fields.status,
      date_gmt: '2026-11-20T15:30:00',
      categories: [3],
    })),
    findPost: vi.fn(async () => null),
  };
  const files = {
    read: vi.fn(async () => ({
      bytes: new Uint8Array([1]),
      mime: 'image/png',
    })),
  };
  const service = new PublicationService(
    prisma as unknown as PrismaService,
    wordpress as unknown as WordPressClient,
    files as unknown as PublicationFiles,
    new ConfigService({ PUBLISHING_ENABLED: enabled }),
  );
  return { service, job, wordpress, prisma };
}

describe('publication retries', () => {
  it('keeps a category mismatch uncertain and never duplicates the post', async () => {
    const { service, job, wordpress } = setup();
    wordpress.uploadImage.mockResolvedValue({
      id: 1,
      url: 'http://localhost:8080/image.png',
    });
    wordpress.updatePost.mockResolvedValue({
      id: 100,
      link: 'http://localhost:8080/?p=100',
      status: 'publish',
      date_gmt: '2026-11-20T15:30:00',
      categories: [99],
    });
    await service.tick();
    expect(job.state).toBe('UNKNOWN');
    expect(job.errorCode).toBe('WORDPRESS_CATEGORY_MISMATCH');
    await service.tick();
    expect(wordpress.createDraft).toHaveBeenCalledTimes(1);
  });
  it('uses the original date and records completion separately', async () => {
    const { service, job, wordpress } = setup();
    wordpress.uploadImage.mockResolvedValue({
      id: 1,
      url: 'http://localhost:8080/image.png',
    });
    await service.tick();
    expect(job.state).toBe('PUBLISHED');
    expect(job.publishedAt).toEqual(new Date('2026-11-20T15:30:00Z'));
    expect(job.completedAt!.getTime()).toBeGreaterThan(
      job.publishedAt!.getTime(),
    );
    expect(wordpress.updatePost).toHaveBeenLastCalledWith(100, {
      status: 'publish',
      date_gmt: '2026-11-20T15:30:00',
    });
  });
  it('blocks missing source dates before any remote resource is created', async () => {
    const { service, job, wordpress } = setup();
    (job.snapshot as unknown as PublicationSnapshot).sourceRegisteredAt = null;
    await service.tick();
    expect(job.state).toBe('FAILED');
    expect(job.errorCode).toBe('SOURCE_PUBLICATION_DATE_MISSING');
    expect(wordpress.createDraft).not.toHaveBeenCalled();
  });
  it('keeps a published post with the wrong date uncertain instead of claiming success', async () => {
    const { service, job, wordpress } = setup();
    wordpress.uploadImage.mockResolvedValue({
      id: 1,
      url: 'http://localhost:8080/image.png',
    });
    wordpress.updatePost.mockImplementation(async (_id, fields) => ({
      id: 100,
      link: 'http://localhost:8080/?p=100',
      status: fields.status,
      date_gmt: '2026-12-01T00:00:00',
    }));
    await service.tick();
    expect(job.state).toBe('UNKNOWN');
    expect(job.errorCode).toBe('WORDPRESS_DATE_MISMATCH');
    await service.tick();
    expect(wordpress.createDraft).toHaveBeenCalledTimes(1);
  });
  it('reuses the draft and successfully uploaded images after a known partial failure', async () => {
    const { service, job, wordpress } = setup();
    wordpress.uploadImage
      .mockResolvedValueOnce({ id: 1, url: 'http://localhost:8080/one.png' })
      .mockRejectedValueOnce(
        new WordPressError(
          'WORDPRESS_REQUEST_FAILED',
          'Known upload rejection',
        ),
      )
      .mockResolvedValueOnce({ id: 2, url: 'http://localhost:8080/two.png' });
    await service.tick();
    expect(job.state).toBe('FAILED');
    expect(job.postId).toBe(100);
    expect(job.media).toHaveProperty('one');
    expect(wordpress.updatePost).not.toHaveBeenCalled();
    job.state = 'QUEUED';
    await service.tick();
    expect(job.state).toBe('PUBLISHED');
    expect(wordpress.createDraft).toHaveBeenCalledTimes(1);
    expect(wordpress.uploadImage).toHaveBeenCalledTimes(3);
    expect(wordpress.updatePost).toHaveBeenLastCalledWith(100, {
      status: 'publish',
      date_gmt: '2026-11-20T15:30:00',
    });
  });

  it('does not create another post when a draft response is lost and lookup cannot resolve it', async () => {
    const { service, job, wordpress } = setup();
    wordpress.createDraft.mockRejectedValueOnce(
      new WordPressError('WORDPRESS_CONNECTION_FAILED', 'Response lost', true),
    );
    await service.tick();
    expect(job.state).toBe('UNKNOWN');
    await service.tick();
    await service.reconcile(job.articleId);
    expect(job.state).toBe('UNKNOWN');
    expect(job.errorCode).toBe('PUBLICATION_RESULT_UNRESOLVED');
    expect(wordpress.createDraft).toHaveBeenCalledTimes(1);
    expect(wordpress.uploadImage).not.toHaveBeenCalled();
  });

  it('rejects publishing while disabled without touching jobs or WordPress', async () => {
    const { service, wordpress, prisma } = setup(false);
    await expect(service.start('id')).rejects.toMatchObject({
      response: { code: 'PUBLISHING_DISABLED' },
    });
    await service.tick();
    expect(prisma.publication.findUnique).not.toHaveBeenCalled();
    expect(wordpress.createDraft).not.toHaveBeenCalled();
  });
});
