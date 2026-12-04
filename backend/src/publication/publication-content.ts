import { ConflictException } from '@nestjs/common';
import { isContentBlocks } from '../articles/validation/content-blocks.validator.js';
import type { PublicationSnapshot, MediaMap } from './publication.types.js';
import { knownCategory } from '../articles/article-category.js';

interface SourceArticle {
  category?: string;
  id: string;
  sourceUrl: string;
  publishedAt: Date | null;
  contentBlocks: unknown;
  images: {
    id: string;
    url: string;
    captionKo: string | null;
    captionEn: string | null;
    href: string | null;
  }[];
}

export function sourcePublicationDate(
  snapshot: Pick<PublicationSnapshot, 'sourceRegisteredAt'>,
): string {
  if (!snapshot.sourceRegisteredAt)
    throw new ConflictException({
      code: 'SOURCE_PUBLICATION_DATE_MISSING',
      message: '한국어 원문의 게시일을 확인한 뒤 게시해 주세요.',
    });
  const date = new Date(snapshot.sourceRegisteredAt);
  if (!Number.isFinite(date.getTime()))
    throw new ConflictException({
      code: 'SOURCE_PUBLICATION_DATE_INVALID',
      message: '원문 게시일 형식이 올바르지 않습니다.',
    });
  if (date.getTime() > Date.now())
    throw new ConflictException({
      code: 'SOURCE_PUBLICATION_DATE_FUTURE',
      message: '원문 게시일이 미래입니다. 원문 날짜를 확인해 주세요.',
    });
  return date.toISOString();
}

function invalid(message: string): never {
  throw new ConflictException({
    code: 'ARTICLE_NOT_READY_TO_PUBLISH',
    message,
  });
}

export function safeWebUrl(value: string): string {
  const url = new URL(value);
  if (
    !['http:', 'https:'].includes(url.protocol) ||
    url.username ||
    url.password
  )
    throw new Error('Invalid web URL.');
  return url.toString();
}

function articleWebUrl(value: string): string {
  try {
    return safeWebUrl(value);
  } catch {
    invalid('기사 원문 또는 이미지 링크가 올바르지 않습니다.');
  }
}

export function publicationSnapshot(
  article: SourceArticle,
): PublicationSnapshot {
  if (!isContentBlocks(article.contentBlocks))
    invalid('기사 본문 구조가 올바르지 않습니다.');
  const snapshot: PublicationSnapshot = {
    ...(knownCategory(article.category) ? { category: article.category } : {}),
    title: '',
    sourceUrl: articleWebUrl(article.sourceUrl),
    sourceRegisteredAt: article.publishedAt?.toISOString() ?? null,
    blocks: [],
    images: [],
  };
  const titles: string[] = [];
  const referenced = new Set<string>();
  for (const block of article.contentBlocks) {
    if (block.type === 'image') {
      referenced.add(block.imageId);
      snapshot.blocks.push(block);
    } else {
      if (!block.textEn?.trim())
        invalid('제목·부제·본문의 영문 번역을 모두 완료해 주세요.');
      if (block.type === 'title') titles.push(block.textEn.trim());
      else
        snapshot.blocks.push({
          type: block.type,
          text: block.textEn.trim(),
          ...(block.href ? { href: articleWebUrl(block.href) } : {}),
        });
    }
  }
  snapshot.title = titles.join('\n');
  if (!snapshot.title) invalid('영문 제목이 필요합니다.');
  if (
    new Set(article.images.map((image) => image.id)).size !==
      article.images.length ||
    referenced.size !== article.images.length
  )
    invalid('기사 이미지 연결을 확인해 주세요.');
  for (const imageId of referenced) {
    const image = article.images.find((item) => item.id === imageId);
    if (!image) invalid('본문에서 참조하는 이미지가 없습니다.');
    if (image.captionKo?.trim() && !image.captionEn?.trim())
      invalid('이미지 캡션의 영문 번역을 완료해 주세요.');
    let pathname: string;
    try {
      pathname = new URL(image.url, 'http://local.invalid').pathname;
    } catch {
      invalid('이미지 저장 주소를 확인해 주세요.');
    }
    const prefix = `/uploads/articles/${article.id}/`;
    if (!pathname.startsWith(prefix))
      invalid('수집 서버에 저장된 기사 이미지만 게시할 수 있습니다.');
    const filename = pathname.slice(prefix.length);
    if (!/^[a-zA-Z0-9_-]+\.(?:jpg|jpeg|png|webp|gif)$/u.test(filename))
      invalid('이미지 파일 이름을 확인해 주세요.');
    snapshot.images.push({
      id: image.id,
      filename,
      caption: image.captionEn?.trim() || null,
      href: image.href ? articleWebUrl(image.href) : null,
    });
  }
  return snapshot;
}

export function publicationCategory(snapshot: PublicationSnapshot): number {
  if (!knownCategory(snapshot.category))
    throw new ConflictException({
      code: 'ARTICLE_CATEGORY_MISSING',
      message: '원문 기사 분류를 확인한 뒤 게시해 주세요.',
    });
  if (
    !Number.isSafeInteger(snapshot.wordpressCategoryId) ||
    snapshot.wordpressCategoryId! <= 0
  )
    throw new ConflictException({
      code: 'WORDPRESS_CATEGORY_MISSING',
      message: '게시 대상 카테고리 연결을 확인해 주세요.',
    });
  return snapshot.wordpressCategoryId!;
}

export function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

const textHtml = (value: string) =>
  escapeHtml(value).replace(/\r?\n/gu, '<br>');

export function publicationExcerpt(snapshot: PublicationSnapshot): string {
  return escapeHtml(
    snapshot.blocks
      .flatMap((block) => (block.type === 'paragraph' ? [block.text] : []))
      .join(' ')
      .trim()
      .split(/\s+/u)
      .slice(0, 42)
      .join(' '),
  );
}

export function renderPublication(
  snapshot: PublicationSnapshot,
  media: MediaMap,
): string {
  const body = snapshot.blocks.map((block) => {
    if (block.type !== 'image') {
      const tag = block.type === 'subtitle' ? 'h2' : 'p';
      const text = textHtml(block.text);
      // 원문에서 문단 전체가 링크였으면 영문 문단도 같은 주소로 연결
      const content = block.href
        ? `<a href="${escapeHtml(safeWebUrl(block.href))}" rel="noopener noreferrer">${text}</a>`
        : text;
      return `<${tag}>${content}</${tag}>`;
    }
    const image = snapshot.images.find((item) => item.id === block.imageId);
    const uploaded = media[block.imageId];
    if (!image || !uploaded) throw new Error('Missing uploaded image.');
    const img = `<img src="${escapeHtml(safeWebUrl(uploaded.url))}" alt="${escapeHtml(image.caption ?? '')}" class="wp-image-${uploaded.id}">`;
    const linked = image.href
      ? `<a href="${escapeHtml(safeWebUrl(image.href))}">${img}</a>`
      : img;
    return `<figure>${linked}${image.caption ? `<figcaption>${textHtml(image.caption)}</figcaption>` : ''}</figure>`;
  });
  body.push(
    `<p><a href="${escapeHtml(snapshot.sourceUrl)}" rel="noopener noreferrer">Original article (Korean)</a></p>`,
  );
  if (snapshot.sourceRegisteredAt) {
    const date = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Seoul',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date(snapshot.sourceRegisteredAt));
    body.push(`<p>Original publication date: ${escapeHtml(date)}</p>`);
  }
  return body.join('\n');
}
