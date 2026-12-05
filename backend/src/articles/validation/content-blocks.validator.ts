import { ValidatorConstraint } from 'class-validator';
import type { ValidatorConstraintInterface } from 'class-validator';

import { isContentBlocks } from '../../review/review-checks.js';
export { isContentBlocks } from '../../review/review-checks.js';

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
