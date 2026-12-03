import { ConflictException, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { readFile, realpath, stat } from 'node:fs/promises';
import { isAbsolute, join, relative, sep } from 'node:path';
import { fileTypeFromBuffer } from 'file-type';
import { storagePaths } from '../collection/storage.paths.js';
import type { PublicationImage } from './publication.types.js';

@Injectable()
export class PublicationFiles {
  private readonly root: string;
  constructor(config: ConfigService) {
    this.root = storagePaths(config).images;
  }

  async read(
    articleId: string,
    image: PublicationImage,
  ): Promise<{ bytes: Uint8Array; mime: string }> {
    try {
      if (
        !/^[0-9a-f-]{36}$/u.test(articleId) ||
        !/^[a-zA-Z0-9_-]+\.(?:jpg|jpeg|png|webp|gif)$/u.test(image.filename)
      )
        throw new Error();
      const root = await realpath(this.root);
      const file = await realpath(
        join(root, 'articles', articleId, image.filename),
      );
      const inside = relative(root, file);
      if (
        !inside ||
        inside === '..' ||
        inside.startsWith(`..${sep}`) ||
        isAbsolute(inside)
      )
        throw new Error();
      const info = await stat(file);
      if (!info.isFile() || info.size > 10 * 1024 * 1024 || !info.size)
        throw new Error();
      const bytes = await readFile(file);
      const detected = await fileTypeFromBuffer(bytes);
      if (
        !detected ||
        !['image/jpeg', 'image/png', 'image/webp', 'image/gif'].includes(
          detected.mime,
        )
      )
        throw new Error();
      return { bytes, mime: detected.mime };
    } catch {
      throw new ConflictException({
        code: 'PUBLICATION_IMAGE_UNAVAILABLE',
        message: '기사 이미지 파일이 없거나 지원하지 않는 형식입니다.',
      });
    }
  }
}
