import { BadRequestException, BadGatewayException } from '@nestjs/common';

export function normalizeArticleUrl(input: string): string {
  try {
    const url = new URL(input);
    if (
      url.protocol !== 'https:' ||
      url.hostname !== 'www.sogang.ac.kr' ||
      url.port ||
      url.username ||
      url.password ||
      !/^\/ko\/detail\/[1-9]\d*\/?$/u.test(url.pathname)
    ) {
      throw new Error();
    }
    const id = url.pathname.split('/').filter(Boolean).at(-1)!;
    return `https://www.sogang.ac.kr/ko/detail/${id}`;
  } catch {
    throw new BadRequestException({
      code: 'INVALID_ARTICLE_URL',
      message:
        'https://www.sogang.ac.kr/ko/detail/기사번호 형식의 주소를 입력해 주세요.',
    });
  }
}

export function allowedSourceUrl(
  value: string,
  kind: 'article' | 'image' | 'list',
): URL {
  try {
    const url = new URL(value);
    const validPath =
      kind === 'list'
        ? url.pathname === '/api/api/v1/mainKo/BbsData/boardList' &&
          ['143', '610', '58'].includes(
            url.searchParams.get('bbsConfigFk') ?? '',
          ) &&
          /^[1-9]\d{0,3}$/.test(url.searchParams.get('pageNum') ?? '') &&
          url.searchParams.get('pageSize') === '100' &&
          [...url.searchParams.keys()].every((key) =>
            ['bbsConfigFk', 'pageNum', 'pageSize'].includes(key),
          )
        : kind === 'article'
          ? /^\/ko\/detail\/[1-9]\d*\/?$/u.test(url.pathname)
          : /^\/(?:dataview\/board|file-fe-prd\/board|file-en\/board)\//u.test(
              url.pathname,
            );
    if (
      url.protocol !== 'https:' ||
      url.hostname !== 'www.sogang.ac.kr' ||
      url.port ||
      url.username ||
      url.password ||
      !validPath
    )
      throw new Error();
    return url;
  } catch {
    throw new BadGatewayException({
      code: 'SOURCE_URL_NOT_ALLOWED',
      message: '기사 또는 이미지가 지원하지 않는 주소를 사용합니다.',
    });
  }
}

export function resolveArticleLink(
  value: string | undefined,
  base: string,
): string | null {
  if (!value) return null;
  try {
    const url = new URL(value, base);
    return ['https:', 'http:'].includes(url.protocol) &&
      !url.username &&
      !url.password
      ? url.toString()
      : null;
  } catch {
    return null;
  }
}
