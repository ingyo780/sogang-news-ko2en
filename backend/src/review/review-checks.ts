import type { ArticleContentBlock } from '../articles/article.types.js';

// Browser-safe checks shared by the review screen, approval and publication.
export interface ReviewCheck {
  id: string;
  code: string;
  key: string;
  label: string;
  message: string;
  resolved: boolean;
  action: 'edit' | 'name' | 'category' | 'date' | 'refresh';
  entityId?: string;
  issueId?: string;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);
const isId = (value: unknown): value is string =>
  typeof value === 'string' && /^[a-zA-Z0-9_-]{1,100}$/u.test(value);

export function readReviewChecks(value: unknown): ReviewCheck[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item: unknown): ReviewCheck[] => {
    if (
      !isRecord(item) ||
      typeof item.id !== 'string' ||
      typeof item.code !== 'string' ||
      typeof item.key !== 'string' ||
      typeof item.label !== 'string' ||
      typeof item.message !== 'string' ||
      typeof item.resolved !== 'boolean' ||
      !['edit', 'name', 'category', 'date', 'refresh'].includes(
        String(item.action),
      )
    )
      return [];
    return [
      {
        id: item.id,
        code: item.code,
        key: item.key,
        label: item.label,
        message: item.message,
        resolved: item.resolved,
        action: item.action as ReviewCheck['action'],
        ...(typeof item.entityId === 'string'
          ? { entityId: item.entityId }
          : {}),
        ...(typeof item.issueId === 'string' ? { issueId: item.issueId } : {}),
      },
    ];
  });
}

export function isWebUrl(value: unknown): value is string {
  if (typeof value !== 'string' || value.length > 2048) return false;
  try {
    const url = new URL(value);
    return (
      ['http:', 'https:'].includes(url.protocol) &&
      !url.username &&
      !url.password
    );
  } catch {
    return false;
  }
}

export function isContentBlocks(
  value: unknown,
): value is ArticleContentBlock[] {
  if (!Array.isArray(value) || value.length < 1 || value.length > 1000)
    return false;
  const textIds = new Set<string>();
  let titleCount = 0;
  let totalLength = 0;
  for (const block of value as unknown[]) {
    if (!isRecord(block)) return false;
    if (block.type === 'image') {
      if (
        !isId(block.imageId) ||
        Object.keys(block).some((key) => !['type', 'imageId'].includes(key))
      )
        return false;
      continue;
    }
    if (
      (block.type !== 'title' &&
        block.type !== 'subtitle' &&
        block.type !== 'paragraph') ||
      !isId(block.id) ||
      textIds.has(block.id) ||
      typeof block.textKo !== 'string' ||
      !block.textKo.trim() ||
      !(
        block.textEn === null ||
        (typeof block.textEn === 'string' && !!block.textEn.trim())
      ) ||
      ('href' in block && !isWebUrl(block.href)) ||
      Object.keys(block).some(
        (key) => !['id', 'type', 'textKo', 'textEn', 'href'].includes(key),
      )
    )
      return false;
    textIds.add(block.id);
    if (block.type === 'title') titleCount++;
    totalLength +=
      block.textKo.length +
      (typeof block.textEn === 'string' ? block.textEn.length : 0);
  }
  return titleCount > 0 && totalLength <= 400000;
}

export interface PublicationReviewArticle {
  id: string;
  sourceUrl: string;
  category?: string;
  publishedAt: string | Date | null;
  contentBlocks: unknown;
  images: {
    id: string;
    url: string;
    captionKo: string | null;
    captionEn: string | null;
    href?: string | null;
  }[];
}

export function sourceDateCheck(
  value: string | Date | null,
  now = Date.now(),
): ReviewCheck {
  const time = value ? new Date(value).getTime() : NaN;
  const code = !value
    ? 'SOURCE_PUBLICATION_DATE_MISSING'
    : !Number.isFinite(time)
      ? 'SOURCE_PUBLICATION_DATE_INVALID'
      : time > now
        ? 'SOURCE_PUBLICATION_DATE_FUTURE'
        : '';
  return {
    id: 'source-date',
    code,
    key: 'metadata:date',
    label: '원문 게시일',
    action: 'date',
    resolved: !code,
    message: !value
      ? '한국어 원문의 게시일을 확인한 뒤 게시해 주세요.'
      : !Number.isFinite(time)
        ? '원문 게시일 형식이 올바르지 않습니다.'
        : time > now
          ? '원문 게시일이 미래입니다. 원문 날짜를 확인해 주세요.'
          : '원문 게시일 확인 완료',
  };
}

export function publicationContentChecks(
  article: PublicationReviewArticle,
): ReviewCheck[] {
  const checks: ReviewCheck[] = [];
  const add = (
    id: string,
    key: string,
    label: string,
    message: string,
    action: ReviewCheck['action'] = 'refresh',
  ) =>
    checks.push({
      id,
      key,
      label,
      message,
      action,
      code: 'ARTICLE_NOT_READY_TO_PUBLISH',
      resolved: false,
    });
  if (!isWebUrl(article.sourceUrl))
    add(
      'source-link',
      'metadata:source',
      '원문 링크',
      '기사 원문 링크를 확인해 주세요.',
    );
  if (!isContentBlocks(article.contentBlocks)) {
    add(
      'content-structure',
      'metadata:content',
      '기사 본문 구조',
      '기사 본문 구조와 문구 길이를 확인해 주세요.',
    );
    return checks;
  }
  const referenced = new Set<string>();
  for (const block of article.contentBlocks) {
    if (block.type === 'image') {
      referenced.add(block.imageId);
      continue;
    }
    if (!block.textEn?.trim())
      add(
        `translation:${block.id}`,
        `text:${block.id}`,
        '영문 번역 누락',
        '제목·부제·본문의 영문 번역을 모두 완료해 주세요.',
        'edit',
      );
  }
  if (
    new Set(article.images.map((image) => image.id)).size !==
      article.images.length ||
    referenced.size !== article.images.length
  )
    add(
      'image-links',
      'metadata:images',
      '이미지 연결',
      '기사 이미지 연결을 확인해 주세요.',
    );
  for (const imageId of referenced) {
    const key = `image:${imageId}`;
    const image = article.images.find((item) => item.id === imageId);
    if (!image) {
      add(
        `image-missing:${imageId}`,
        key,
        '이미지 누락',
        '본문에서 참조하는 이미지가 없습니다.',
      );
      continue;
    }
    if (image.captionKo?.trim() && !image.captionEn?.trim())
      add(
        `caption:${imageId}`,
        key,
        '캡션 번역 누락',
        '이미지 캡션의 영문 번역을 완료해 주세요.',
        'edit',
      );
    if ((image.captionEn?.length ?? 0) > 10000)
      add(
        `caption-length:${imageId}`,
        key,
        '캡션 길이',
        '영문 캡션은 10,000자 이내로 수정해 주세요.',
        'edit',
      );
    let filename = '';
    try {
      const pathname = new URL(image.url, 'http://local.invalid').pathname;
      const prefix = `/uploads/articles/${article.id}/`;
      if (pathname.startsWith(prefix)) filename = pathname.slice(prefix.length);
    } catch {
      /* Report as an invalid storage address below. */
    }
    if (!/^[a-zA-Z0-9_-]+\.(?:jpg|jpeg|png|webp|gif)$/u.test(filename))
      add(
        `image-path:${imageId}`,
        key,
        '이미지 저장 주소',
        '수집 서버에 저장된 기사 이미지 주소와 파일 이름을 확인해 주세요.',
      );
    if (image.href && !isWebUrl(image.href))
      add(
        `image-href:${imageId}`,
        key,
        '이미지 링크',
        '이미지 링크가 올바르지 않습니다.',
      );
  }
  return checks;
}

export function publicationReviewChecks(
  article: PublicationReviewArticle,
  now = Date.now(),
): ReviewCheck[] {
  const categoryKnown = ['NEWS', 'PEOPLE', 'RESEARCH'].includes(
    article.category ?? '',
  );
  return [
    {
      id: 'category',
      key: 'metadata:category',
      label: '기사 분류',
      action: 'category',
      resolved: categoryKnown,
      code: categoryKnown ? '' : 'ARTICLE_CATEGORY_MISSING',
      message: categoryKnown
        ? '기사 분류 확인 완료'
        : '원문 기사 분류를 확인한 뒤 게시해 주세요.',
    },
    sourceDateCheck(article.publishedAt, now),
    ...publicationContentChecks(article),
  ];
}
