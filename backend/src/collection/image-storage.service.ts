import {
  BadGatewayException,
  HttpException,
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { mkdir, rename, rm, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileTypeFromBuffer } from 'file-type';
import { SourceClient } from './source-client.service.js';
import { storagePaths } from './storage.paths.js';
import type { ExtractedArticle } from './collection.types.js';
import type { CreateArticleImageDto } from '../articles/dto/create-article-image.dto.js';

export interface StoredArticleFiles {
  articleId: string;
  images: CreateArticleImageDto[];
  imagesPromoted: boolean;
  sourcePromoted: boolean;
}

@Injectable()
export class ImageStorageService {
  private readonly logger = new Logger(ImageStorageService.name);
  private readonly paths;

  constructor(
    config: ConfigService,
    private readonly source: SourceClient,
  ) {
    this.paths = storagePaths(config);
  }

  async stage(
    articleId: string,
    article: ExtractedArticle,
  ): Promise<StoredArticleFiles> {
    this.validateId(articleId);
    const batch: StoredArticleFiles = {
      articleId,
      images: [],
      imagesPromoted: false,
      sourcePromoted: false,
    };
    const stage = join(this.paths.staging, articleId);
    try {
      await mkdir(join(stage, 'images'), { recursive: true });
      let totalBytes = 0;
      const deadline = Date.now() + 120000;
      for (const image of article.images) {
        if (Date.now() > deadline)
          throw new BadGatewayException({
            code: 'IMAGE_BATCH_TIMEOUT',
            message: '이미지 수집 시간이 초과되었습니다.',
          });
        const buffer = await this.source.download(image.sourceUrl, 'image');
        totalBytes += buffer.length;
        if (totalBytes > 60 * 1024 * 1024)
          throw new BadGatewayException({
            code: 'IMAGE_BATCH_SIZE_EXCEEDED',
            message: '기사 이미지의 전체 크기는 60MB까지만 지원합니다.',
          });
        let detected;
        try {
          detected = await fileTypeFromBuffer(buffer);
        } catch {
          detected = undefined;
        }
        if (
          !detected ||
          !['image/jpeg', 'image/png', 'image/webp', 'image/gif'].includes(
            detected.mime,
          )
        ) {
          throw new BadGatewayException({
            code: 'IMAGE_FORMAT_UNSUPPORTED',
            message: 'JPG·PNG·WebP·GIF 이미지 파일만 수집할 수 있습니다.',
          });
        }
        this.validateId(image.id);
        const filename = `${image.id}.${detected.ext}`;
        await writeFile(join(stage, 'images', filename), buffer, {
          flag: 'wx',
        });
        batch.images.push({
          ...image,
          url: `/uploads/articles/${articleId}/${filename}`,
        });
      }
      await writeFile(
        join(stage, 'source.json'),
        JSON.stringify({
          sourceUrl: article.sourceUrl,
          sourceArticleId: article.sourceArticleId,
          sourceBoardId: article.sourceBoardId,
          sourceTitle: article.sourceTitle,
          sourceRegisteredAt: article.sourceRegisteredAt,
          sourceHtml: article.sourceHtml,
          sourceHash: createHash('sha256')
            .update(article.sourceHtml)
            .digest('hex'),
          warnings: article.warnings,
          extractorVersion: 'sogang-v1',
          collectedAt: new Date().toISOString(),
        }),
        { flag: 'wx' },
      );
      return batch;
    } catch (error) {
      await this.cleanup(batch);
      if (error instanceof HttpException) throw error;
      throw new ServiceUnavailableException({
        code: 'IMAGE_STORAGE_FAILED',
        message:
          '이미지 파일을 저장하지 못했습니다. 저장소 상태를 확인해 주세요.',
      });
    }
  }

  async promote(batch: StoredArticleFiles): Promise<void> {
    this.validateId(batch.articleId);
    try {
      await mkdir(join(this.paths.images, 'articles'), { recursive: true });
      await mkdir(this.paths.sources, { recursive: true });
      await rename(
        join(this.paths.staging, batch.articleId, 'images'),
        join(this.paths.images, 'articles', batch.articleId),
      );
      batch.imagesPromoted = true;
      await rename(
        join(this.paths.staging, batch.articleId, 'source.json'),
        join(this.paths.sources, `${batch.articleId}.json`),
      );
      batch.sourcePromoted = true;
      await this.removeOwnedDirectory(
        join(this.paths.staging, batch.articleId),
      );
    } catch {
      throw new ServiceUnavailableException({
        code: 'IMAGE_STORAGE_FAILED',
        message: '수집한 파일의 저장을 완료하지 못했습니다.',
      });
    }
  }

  async cleanup(batch: StoredArticleFiles): Promise<void> {
    this.validateId(batch.articleId);
    try {
      await this.removeOwnedDirectory(
        join(this.paths.staging, batch.articleId),
      );
      if (batch.imagesPromoted)
        await this.removeOwnedDirectory(
          join(this.paths.images, 'articles', batch.articleId),
        );
      if (batch.sourcePromoted)
        await this.removeOwnedDirectory(
          join(this.paths.sources, `${batch.articleId}.json`),
        );
    } catch {
      this.logger.error(`Collection file cleanup failed: ${batch.articleId}`);
    }
  }

  private async removeOwnedDirectory(target: string) {
    const absolute = resolve(target);
    const inside = relative(this.paths.root, absolute);
    if (
      !inside ||
      isAbsolute(inside) ||
      inside === '..' ||
      inside.startsWith(`..${sep}`)
    ) {
      throw new Error('Refusing to remove a path outside collection storage.');
    }
    await rm(absolute, { recursive: true, force: true });
  }

  private validateId(value: string) {
    if (
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u.test(
        value,
      )
    ) {
      throw new Error('Invalid storage identifier.');
    }
  }
}
