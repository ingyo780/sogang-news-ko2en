import {
  BadGatewayException,
  ConflictException,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { ArticlesService } from '../articles/articles.service.js';
import { CreateArticleDto } from '../articles/dto/create-article.dto.js';
import { SourceClient } from './source-client.service.js';
import { SogangArticleExtractor } from './sogang-article.extractor.js';
import { ImageStorageService } from './image-storage.service.js';
import { normalizeArticleUrl } from './sogang-url.js';
import type { CollectionResult } from './collection.types.js';
import type { StoredArticleFiles } from './image-storage.service.js';
import { CollectionHistoryService } from './collection-history.service.js';
import { categoryForBoard } from '../articles/article-category.js';

function collectionError(error: unknown) {
  const body = error instanceof HttpException ? error.getResponse() : null;
  return body && typeof body === 'object'
    ? (body as { code?: string; message?: string })
    : undefined;
}

const imageErrors = new Set([
  'SOURCE_SIZE_EXCEEDED',
  'SOURCE_URL_NOT_ALLOWED',
  'SOURCE_CONTENT_TYPE_INVALID',
  'SOURCE_REDIRECT_FAILED',
  'SOURCE_EMPTY',
  'SOURCE_TIMEOUT',
  'SOURCE_REQUEST_FAILED',
  'IMAGE_DOWNLOAD_FAILED',
  'IMAGE_BATCH_TIMEOUT',
  'IMAGE_BATCH_SIZE_EXCEEDED',
  'IMAGE_FORMAT_UNSUPPORTED',
]);

@Injectable()
export class CollectionService {
  private readonly logger = new Logger(CollectionService.name);
  private readonly inFlight = new Map<
    string,
    { task: Promise<CollectionResult>; textOnly: boolean }
  >();

  constructor(
    private readonly articles: ArticlesService,
    private readonly source: SourceClient,
    private readonly extractor: SogangArticleExtractor,
    private readonly storage: ImageStorageService,
    private readonly history: CollectionHistoryService,
  ) {}

  async collect(inputUrl: string, textOnly = false): Promise<CollectionResult> {
    const url = normalizeArticleUrl(inputUrl);
    const pending = this.inFlight.get(url);
    if (pending?.textOnly === textOnly)
      return { article: (await pending.task).article, created: false };
    if (pending || this.inFlight.size >= 3)
      throw new HttpException(
        {
          code: 'COLLECTION_BUSY',
          message: '수집 작업이 진행 중입니다. 잠시 후 다시 시도해 주세요.',
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    const task = this.collectOne(url, textOnly).then(async (result) => {
      try {
        await this.history.record(result.article, result.created);
      } catch {
        throw new ServiceUnavailableException({
          code: 'COLLECTION_HISTORY_SAVE_FAILED',
          message:
            '기사는 저장되어 있으나 수집 이력 갱신을 확인하지 못했습니다. 같은 URL로 다시 조회해 주세요.',
        });
      }
      return result;
    });
    this.inFlight.set(url, { task, textOnly });
    try {
      return await task;
    } finally {
      this.inFlight.delete(url);
    }
  }

  private async collectOne(
    url: string,
    textOnly: boolean,
  ): Promise<CollectionResult> {
    const existing = await this.articles.findBySourceUrl(url);
    if (existing) return { article: existing, created: false };
    const articleId = randomUUID();
    const extracted = await this.extractSource(url, textOnly);
    if (extracted.warnings.length)
      this.logger.warn(
        `Article ${extracted.sourceArticleId}: ${[...new Set(extracted.warnings)].join(', ')}`,
      );
    let batch: StoredArticleFiles | undefined;
    let databaseAttempted = false;
    try {
      batch = await this.storage.stage(articleId, extracted);
      const input = plainToInstance(CreateArticleDto, {
        sourceUrl: url,
        sourceBoardId: extracted.sourceBoardId,
        category: categoryForBoard(extracted.sourceBoardId),
        contentBlocks: extracted.contentBlocks,
        images: batch.images,
        authorName: extracted.authorName,
        publishedAt: extracted.publishedAt,
      });
      if (
        (await validate(input, { whitelist: true, forbidNonWhitelisted: true }))
          .length
      ) {
        throw new BadGatewayException({
          code: textOnly
            ? 'TEXT_ONLY_SOURCE_UNAVAILABLE'
            : 'EXTRACTED_ARTICLE_INVALID',
          message: textOnly
            ? '원문에서 가져온 텍스트나 기사 정보가 저장 형식과 일치하지 않습니다.'
            : '추출한 기사 정보가 저장 형식과 일치하지 않습니다.',
        });
      }
      await this.storage.promote(batch);
      databaseAttempted = true;
      const article = await this.articles.create(input, articleId);
      return { article, created: true };
    } catch (error) {
      if (databaseAttempted) {
        // A lost response can follow a committed insert. Do not delete its files blindly.
        let saved;
        try {
          saved = await this.articles.findBySourceUrl(url);
        } catch {
          this.logger.error(
            `Collection persistence result unknown; files retained: ${articleId}`,
          );
          throw new ServiceUnavailableException({
            code: 'COLLECTION_SAVE_UNKNOWN',
            message:
              '기사 저장 결과를 확인할 수 없습니다. 잠시 후 같은 URL로 다시 조회해 주세요.',
          });
        }
        if (saved?.id === articleId) return { article: saved, created: true };
        if (batch) await this.storage.cleanup(batch);
        if (saved && error instanceof ConflictException)
          return { article: saved, created: false };
      } else if (batch) await this.storage.cleanup(batch);
      else if (!textOnly) {
        const failure = collectionError(error);
        if (failure?.code && imageErrors.has(failure.code))
          throw new BadGatewayException({
            code: 'COLLECTION_TEXT_ONLY_AVAILABLE',
            message: failure.message ?? '기사 이미지를 수집하지 못했습니다.',
          });
      }
      throw error;
    }
  }

  private async extractSource(url: string, textOnly: boolean) {
    try {
      const html = await this.source.download(url, 'article');
      return this.extractor.extract(html, url, textOnly);
    } catch (error) {
      const failure = collectionError(error);
      if (
        !textOnly ||
        !(error instanceof HttpException) ||
        !failure?.code ||
        failure.code === 'TEXT_ONLY_NO_BODY'
      )
        throw error;
      throw new HttpException(
        {
          code: 'TEXT_ONLY_SOURCE_UNAVAILABLE',
          message: `텍스트만 수집하지 못했습니다. ${failure.message ?? '원문을 확인해 주세요.'}`,
        },
        error.getStatus(),
      );
    }
  }
}
