import {
  BadGatewayException,
  GatewayTimeoutException,
  HttpException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { getCACertificates, setDefaultCACertificates } from 'node:tls';
import { allowedSourceUrl } from './sogang-url.js';

@Injectable()
export class SourceClient {
  constructor() {
    // Add the OS trust store without disabling certificate or hostname checks.
    setDefaultCACertificates([
      ...new Set([
        ...getCACertificates('default'),
        ...getCACertificates('system'),
      ]),
    ]);
  }

  async download(
    value: string,
    kind: 'article' | 'image' | 'list',
  ): Promise<Buffer> {
    const limit = kind !== 'image' ? 5 * 1024 * 1024 : 10 * 1024 * 1024;
    const signal = AbortSignal.timeout(20000);
    let url = allowedSourceUrl(value, kind);
    try {
      for (let redirects = 0; redirects <= 3; redirects++) {
        const response = await fetch(url, {
          signal,
          redirect: 'manual',
          headers: {
            'User-Agent': 'SogangNewsKo2En/0.1',
            Accept:
              kind === 'list'
                ? 'application/json'
                : kind === 'article'
                  ? 'text/html'
                  : 'image/*',
          },
        });
        if ([301, 302, 303, 307, 308].includes(response.status)) {
          await response.body?.cancel();
          const location = response.headers.get('location');
          if (!location || redirects === 3)
            throw new BadGatewayException({
              code: 'SOURCE_REDIRECT_FAILED',
              message: '원문 페이지의 이동 주소를 확인할 수 없습니다.',
            });
          url = allowedSourceUrl(new URL(location, url).toString(), kind);
          continue;
        }
        if (!response.ok) {
          await response.body?.cancel();
          if (kind === 'article' && response.status === 404) {
            throw new NotFoundException({
              code: 'ARTICLE_SOURCE_NOT_FOUND',
              message: '원본 기사를 찾을 수 없습니다.',
            });
          }
          throw new BadGatewayException({
            code:
              kind === 'image'
                ? 'IMAGE_DOWNLOAD_FAILED'
                : 'SOURCE_REQUEST_FAILED',
            message:
              kind === 'image'
                ? '기사 이미지를 내려받지 못했습니다.'
                : '원문 사이트에 접속하지 못했습니다.',
          });
        }
        const contentType =
          response.headers.get('content-type')?.toLowerCase() ?? '';
        if (
          (kind === 'article' &&
            !/^(?:text\/html|application\/xhtml\+xml)(?:;|$)/u.test(
              contentType,
            )) ||
          (kind === 'image' && contentType.includes('text/html')) ||
          (kind === 'list' && !/^application\/json(?:;|$)/u.test(contentType))
        ) {
          await response.body?.cancel();
          throw new BadGatewayException({
            code: 'SOURCE_CONTENT_TYPE_INVALID',
            message: '원문 응답의 파일 형식이 올바르지 않습니다.',
          });
        }
        if (Number(response.headers.get('content-length')) > limit) {
          await response.body?.cancel();
          throw this.tooLarge(kind);
        }
        if (!response.body)
          throw new BadGatewayException({
            code: 'SOURCE_EMPTY',
            message: '원문 응답이 비어 있습니다.',
          });
        const reader = response.body.getReader();
        const chunks: Uint8Array[] = [];
        let size = 0;
        try {
          while (true) {
            const chunk = await reader.read();
            if (chunk.done) break;
            size += chunk.value.byteLength;
            if (size > limit) throw this.tooLarge(kind);
            chunks.push(chunk.value);
          }
        } catch (error) {
          await reader.cancel().catch(() => undefined);
          throw error;
        } finally {
          reader.releaseLock();
        }
        return Buffer.concat(chunks);
      }
      throw new Error('Redirect limit exceeded');
    } catch (error) {
      if (error instanceof HttpException) throw error;
      if (signal.aborted)
        throw new GatewayTimeoutException({
          code: 'SOURCE_TIMEOUT',
          message:
            '원문 또는 이미지 응답 시간이 초과되었습니다. 잠시 후 다시 시도해 주세요.',
        });
      throw new BadGatewayException({
        code: 'SOURCE_REQUEST_FAILED',
        message: '원문 또는 이미지에 접속하지 못했습니다.',
      });
    }
  }

  private tooLarge(kind: 'article' | 'image' | 'list') {
    return new BadGatewayException({
      code: 'SOURCE_SIZE_EXCEEDED',
      message:
        kind === 'image'
          ? '이미지 파일은 한 장당 10MB까지만 지원합니다.'
          : '원문 페이지가 지원하는 크기를 초과했습니다.',
    });
  }
}
