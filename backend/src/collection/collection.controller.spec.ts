import { CollectionController } from './collection.controller.js';
import { CollectionService } from './collection.service.js';
import type { Response } from 'express';
import type { ArticleResponse } from '../articles/article.types.js';
import type { ArticlesService } from '../articles/articles.service.js';
import type { SourceClient } from './source-client.service.js';
import type { SogangArticleExtractor } from './sogang-article.extractor.js';
import type { ImageStorageService } from './image-storage.service.js';
import type { CollectionHistoryService } from './collection-history.service.js';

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
});
