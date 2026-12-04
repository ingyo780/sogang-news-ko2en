import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { escapeHtml, safeWebUrl } from './publication-content.js';
import { categorySlugs } from '../articles/article-category.js';
import type { KnownCategory } from '../articles/article-category.js';
import type {
  PublicationImage,
  WordPressMedia,
  WordPressPost,
} from './publication.types.js';

export class WordPressError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly uncertain = false,
  ) {
    super(message);
  }
}

@Injectable()
export class WordPressClient {
  readonly baseUrl: string;
  private readonly authorization: string;
  constructor(config: ConfigService) {
    this.baseUrl = config.getOrThrow<string>('WP_BASE_URL');
    this.authorization = `Basic ${Buffer.from(`${config.get<string>('WP_USERNAME') ?? ''}:${config.get<string>('WP_APP_PASSWORD') ?? ''}`).toString('base64')}`;
  }

  postSlug(articleId: string) {
    return `sogang-article-${articleId}`;
  }
  mediaSlug(articleId: string, imageId: string) {
    return `sogang-image-${articleId}-${imageId}`;
  }

  async getCategoryId(category: KnownCategory): Promise<number> {
    const slug = categorySlugs[category];
    const rows = await this.request(`categories?slug=${slug}&hide_empty=false`);
    const found = Array.isArray(rows)
      ? rows.filter(
          (row: unknown) =>
            row &&
            typeof row === 'object' &&
            'slug' in row &&
            row.slug === slug,
        )
      : [];
    if (
      found.length !== 1 ||
      !Number.isSafeInteger(found[0].id) ||
      found[0].id <= 0
    )
      throw new WordPressError(
        'WORDPRESS_CATEGORY_MISSING',
        'WordPress 기사 카테고리가 연결되지 않았습니다. 관리자에게 카테고리 설정을 요청하세요.',
      );
    return found[0].id as number;
  }

  private async request(
    endpoint: string,
    method = 'GET',
    body?: object | FormData,
  ): Promise<unknown> {
    const mutation = method !== 'GET';
    let response: Response;
    // The query-string REST route also works with WordPress's default plain permalinks.
    const [route, query] = endpoint.split('?');
    const url = new URL(`${this.baseUrl}/`);
    url.searchParams.set('rest_route', `/wp/v2/${route}`);
    for (const [key, value] of new URLSearchParams(query))
      url.searchParams.append(key, value);
    try {
      response = await fetch(url.toString(), {
        method,
        redirect: 'error',
        signal: AbortSignal.timeout(25000),
        headers: {
          Authorization: this.authorization,
          ...(body && !(body instanceof FormData)
            ? { 'Content-Type': 'application/json' }
            : {}),
        },
        body:
          body instanceof FormData
            ? body
            : body
              ? JSON.stringify(body)
              : undefined,
      });
    } catch {
      throw new WordPressError(
        'WORDPRESS_CONNECTION_FAILED',
        'WordPress 응답을 확인할 수 없습니다.',
        mutation,
      );
    }
    if (!response.ok) {
      await response.body?.cancel();
      throw new WordPressError(
        response.status === 401 || response.status === 403
          ? 'WORDPRESS_AUTH_FAILED'
          : 'WORDPRESS_REQUEST_FAILED',
        response.status === 401 || response.status === 403
          ? 'WordPress 계정·앱 비밀번호·게시 권한을 확인해 주세요.'
          : 'WordPress 요청을 처리하지 못했습니다.',
        mutation && response.status >= 500,
      );
    }
    try {
      return await response.json();
    } catch {
      throw new WordPressError(
        'WORDPRESS_RESPONSE_INVALID',
        'WordPress 응답 형식이 올바르지 않습니다.',
        mutation,
      );
    }
  }

  private post(value: unknown, mutation: boolean): WordPressPost {
    const record = value as Partial<WordPressPost> | null;
    if (
      !record ||
      !Number.isSafeInteger(record.id) ||
      record.id! <= 0 ||
      typeof record.status !== 'string' ||
      typeof record.link !== 'string'
    )
      throw new WordPressError(
        'WORDPRESS_RESPONSE_INVALID',
        'WordPress 글 정보를 확인할 수 없습니다.',
        mutation,
      );
    try {
      safeWebUrl(record.link);
    } catch {
      throw new WordPressError(
        'WORDPRESS_RESPONSE_INVALID',
        'WordPress 글 주소를 확인할 수 없습니다.',
        mutation,
      );
    }
    return record as WordPressPost;
  }

  private media(value: unknown): WordPressMedia {
    const record = value as { id?: number; source_url?: string } | null;
    if (
      !record ||
      !Number.isSafeInteger(record.id) ||
      record.id! <= 0 ||
      typeof record.source_url !== 'string'
    )
      throw new WordPressError(
        'WORDPRESS_RESPONSE_INVALID',
        'WordPress 이미지 정보를 확인할 수 없습니다.',
        true,
      );
    try {
      safeWebUrl(record.source_url);
    } catch {
      throw new WordPressError(
        'WORDPRESS_RESPONSE_INVALID',
        'WordPress 이미지 주소를 확인할 수 없습니다.',
        true,
      );
    }
    return { id: record.id!, url: record.source_url };
  }

  async createDraft(articleId: string, title: string) {
    return this.post(
      await this.request('posts', 'POST', {
        title: escapeHtml(title),
        slug: this.postSlug(articleId),
        status: 'draft',
        comment_status: 'closed',
        ping_status: 'closed',
      }),
      true,
    );
  }
  async getPost(id: number) {
    return this.post(await this.request(`posts/${id}?context=edit`), false);
  }
  async updatePost(id: number, fields: object) {
    return this.post(await this.request(`posts/${id}`, 'POST', fields), true);
  }
  async findPost(articleId: string): Promise<WordPressPost | null> {
    const query = new URLSearchParams({
      slug: this.postSlug(articleId),
      context: 'edit',
    });
    for (const status of ['draft', 'publish', 'pending', 'private', 'future'])
      query.append('status[]', status);
    const result = await this.request(`posts?${query}`);
    if (!Array.isArray(result) || result.length !== 1) return null;
    return this.post(result[0], false);
  }
  async findMedia(
    articleId: string,
    imageId: string,
  ): Promise<WordPressMedia | null> {
    const query = new URLSearchParams({
      slug: this.mediaSlug(articleId, imageId),
      context: 'edit',
    });
    const result = await this.request(`media?${query}`);
    if (!Array.isArray(result) || result.length !== 1) return null;
    return this.media(result[0]);
  }
  async uploadImage(
    articleId: string,
    postId: number,
    image: PublicationImage,
    file: { bytes: Uint8Array; mime: string },
  ) {
    const form = new FormData();
    form.set(
      'file',
      new Blob([new Uint8Array(file.bytes)], { type: file.mime }),
      `${articleId}-${image.filename}`,
    );
    form.set('slug', this.mediaSlug(articleId, image.id));
    form.set('title', image.caption ?? 'Article image');
    form.set('alt_text', image.caption ?? '');
    form.set(
      'caption',
      image.caption ? escapeHtml(image.caption).replace(/\r?\n/gu, '<br>') : '',
    );
    form.set('post', String(postId));
    return this.media(await this.request('media', 'POST', form));
  }
}
