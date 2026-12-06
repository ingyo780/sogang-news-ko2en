import { CollectionController } from './collection.controller.js';
import { CollectionService } from './collection.service.js';
import type { Response } from 'express';
import type { ArticleResponse } from '../articles/article.types.js';
import type { ArticlesService } from '../articles/articles.service.js';
import type { SourceClient } from './source-client.service.js';
import type { SogangArticleExtractor } from './sogang-article.extractor.js';
import type { ImageStorageService } from './image-storage.service.js';
import type { CollectionHistoryService } from './collection-history.service.js';
import { BadGatewayException } from '@nestjs/common';
import { stringify } from 'devalue';
import { SogangArticleExtractor as Extractor } from './sogang-article.extractor.js';

describe('collection origin', () => {
  it.each([true, false])(
    'reports whether the article was newly extracted (created=%s)',
    async (created) => {
      const article = { id: 'article', status: 'IN_REVIEW' } as ArticleResponse;
      const collection = {
        collect: vi.fn().mockResolvedValue({ article, created }),
      };
      const controller = new CollectionController(
        collection as unknown as CollectionService,
      );
      const response = { status: vi.fn() };
      expect(
        await controller.collect(
          { url: 'https://www.sogang.ac.kr/ko/detail/1' },
          response as unknown as Response,
        ),
      ).toEqual({
        ...article,
        collectionOrigin: created ? 'extracted' : 'database',
      });
      expect(response.status).toHaveBeenCalledWith(created ? 201 : 200);
    },
  );
  it('returns a stored article without downloading or extracting it again', async () => {
    const article = { id: 'stored', status: 'APPROVED' };
    const articles = { findBySourceUrl: vi.fn().mockResolvedValue(article) };
    const source = { download: vi.fn() };
    const extractor = { extract: vi.fn() };
    const storage = { stage: vi.fn() };
    const service = new CollectionService(
      articles as unknown as ArticlesService,
      source as unknown as SourceClient,
      extractor as unknown as SogangArticleExtractor,
      storage as unknown as ImageStorageService,
      {
        record: vi.fn().mockResolvedValue(undefined),
      } as unknown as CollectionHistoryService,
    );
    expect(
      await service.collect('https://www.sogang.ac.kr/ko/detail/1'),
    ).toEqual({ article, created: false });
    expect(source.download).not.toHaveBeenCalled();
    expect(extractor.extract).not.toHaveBeenCalled();
    expect(storage.stage).not.toHaveBeenCalled();
  });

  it('saves text after a size-limited image fails and the user confirms the retry', async () => {
    const url = 'https://www.sogang.ac.kr/ko/detail/1';
    const data = stringify({
      data: {
        article: {
          data: {
            pkId: 1,
            title: '제목',
            content: '<p>본문</p><img src="/dataview/board/58/big.jpg">',
          },
        },
      },
    });
    const articles = {
      findBySourceUrl: vi.fn().mockResolvedValue(null),
      create: vi.fn().mockImplementation(async (input) => input),
    };
    const source = {
      download: vi
        .fn()
        .mockResolvedValue(
          Buffer.from(`<script id="__NUXT_DATA__">${data}</script>`),
        ),
    };
    const storage = {
      stage: vi.fn().mockImplementation(async (id, article) => {
        if (article.images.length)
          throw new BadGatewayException({
            code: 'SOURCE_SIZE_EXCEEDED',
            message: '이미지 파일은 한 장당 10MB까지만 지원합니다.',
          });
        return {
          articleId: id,
          images: [],
          imagesPromoted: false,
          sourcePromoted: false,
        };
      }),
      promote: vi.fn().mockResolvedValue(undefined),
    };
    const history = { record: vi.fn().mockResolvedValue(undefined) };
    const service = new CollectionService(
      articles as unknown as ArticlesService,
      source as unknown as SourceClient,
      new Extractor(),
      storage as unknown as ImageStorageService,
      history as unknown as CollectionHistoryService,
    );

    await expect(service.collect(url)).rejects.toMatchObject({
      response: { code: 'COLLECTION_TEXT_ONLY_AVAILABLE' },
    });
    expect(articles.create).not.toHaveBeenCalled();
    await expect(service.collect(url, true)).resolves.toMatchObject({
      created: true,
      article: {
        images: [],
        contentBlocks: [
          { type: 'title', textKo: '제목', textEn: null },
          { type: 'paragraph', textKo: '본문', textEn: null },
        ],
      },
    });
    expect(articles.create).toHaveBeenCalledTimes(1);
    expect(history.record).toHaveBeenCalledTimes(1);
    expect(source.download.mock.calls).toEqual([
      [url, 'article'],
      [url, 'article'],
    ]);
  });
});
