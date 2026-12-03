import { ValidatorConstraint } from 'class-validator';
import type { ValidatorConstraintInterface } from 'class-validator';
import type { ArticleContentBlock } from '../article.types.js';

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

const isId = (value: unknown): value is string =>
  typeof value === 'string' && /^[a-zA-Z0-9_-]{1,100}$/u.test(value);

// 문단 링크: http(s) 주소만 허용
const isWebUrl = (value: unknown): value is string => {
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
};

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

@ValidatorConstraint({ name: 'contentBlocks', async: false })
export class ContentBlocksValidator implements ValidatorConstraintInterface {
  validate(value: unknown) {
    return isContentBlocks(value);
  }

  defaultMessage() {
    return 'contentBlocks must contain a title and valid title/subtitle/paragraph/image blocks; text IDs must be unique and textEn must be text or null.';
  }
}

@ValidatorConstraint({ name: 'imageAddress', async: false })
export class ImageAddressValidator implements ValidatorConstraintInterface {
  validate(value: unknown) {
    if (
      typeof value !== 'string' ||
      value.length > 2048 ||
      /[\\\s]/u.test(value)
    )
      return false;
    try {
      if (value.startsWith('/') && !value.startsWith('//')) {
        return (
          !value.includes('?') &&
          !value.includes('#') &&
          !decodeURIComponent(value)
            .split('/')
            .some((part) => part === '.' || part === '..')
        );
      }
      const url = new URL(value);
      return (
        ['http:', 'https:'].includes(url.protocol) &&
        !!url.hostname &&
        !url.username &&
        !url.password
      );
    } catch {
      return false;
    }
  }

  defaultMessage() {
    return 'url must be an HTTP(S) image address or a root-relative file URL.';
  }
}
