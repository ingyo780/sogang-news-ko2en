import { BadGatewayException, BadRequestException } from '@nestjs/common';
import { load } from 'cheerio';
import { categoryBoards } from '../articles/article-category.js';
import type { KnownCategory } from '../articles/article-category.js';

export function collectionRange(startDate: string, endDate: string) {
  const valid = (value: string) =>
    /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    Number.isFinite(Date.parse(`${value}T00:00:00Z`)) &&
    new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value;
  if (!valid(startDate) || !valid(endDate) || startDate > endDate)
    throw new BadRequestException({
      code: 'COLLECTION_RANGE_INVALID',
      message:
        '시작일과 종료일을 확인해 주세요. 종료일은 시작일 이후여야 합니다.',
    });
  return {
    from: Date.parse(`${startDate}T00:00:00+09:00`),
    until: Date.parse(`${endDate}T00:00:00+09:00`) + 86400000,
  };
}
export function sourceListUrl(category: KnownCategory, page: number) {
  return `https://www.sogang.ac.kr/api/api/v1/mainKo/BbsData/boardList?${new URLSearchParams({ bbsConfigFk: categoryBoards[category], pageNum: String(page), pageSize: '100' })}`;
}
export function sourceDate(raw: unknown): string | null {
  if (typeof raw !== 'string' || !/^\d{14}$/.test(raw)) return null;
  const local = `${raw.slice(0, 4)}-${raw.slice(4, 6)}-${raw.slice(6, 8)}T${raw.slice(8, 10)}:${raw.slice(10, 12)}:${raw.slice(12, 14)}`;
  const date = new Date(`${local}Z`);
  return Number.isFinite(date.getTime()) &&
    date.toISOString().slice(0, 19) === local
    ? new Date(date.getTime() - 9 * 3600000).toISOString()
    : null;
}
export interface SourceListItem {
  sourceId: string;
  sourceUrl: string;
  titleKo: string;
  category: KnownCategory;
  publishedAt: string | null;
}
export function parseSourceList(
  bytes: Buffer,
  category: KnownCategory,
  requestedPage: number,
): { items: SourceListItem[]; pages: number } {
  const invalid = () =>
    new BadGatewayException({
      code: 'SOURCE_LIST_INVALID',
      message:
        '기사 목록 구조를 확인할 수 없습니다. 원문 목록을 확인하고 다시 조회하세요.',
    });
  let data: Record<string, unknown>;
  try {
    data = (
      JSON.parse(bytes.toString('utf8')) as { data: Record<string, unknown> }
    ).data;
  } catch {
    throw invalid();
  }
  if (
    !data ||
    !Array.isArray(data.list) ||
    !Number.isInteger(data.pages) ||
    Number(data.pages) < 0 ||
    Number(data.pages) > 9999 ||
    Number(data.pageNum) !== requestedPage ||
    data.list.length > 100
  )
    throw invalid();
  const items = data.list.map((value: unknown) => {
    if (!value || typeof value !== 'object') throw invalid();
    const row = value as Record<string, unknown>;
    const sourceId = String(row.pkId);
    if (
      !/^[1-9]\d{0,29}$/.test(sourceId) ||
      typeof row.title !== 'string' ||
      String(row.configId) !== categoryBoards[category]
    )
      throw invalid();
    return {
      sourceId,
      sourceUrl: `https://www.sogang.ac.kr/ko/detail/${sourceId}`,
      titleKo: load(row.title).text().trim() || '제목 없는 기사',
      category,
      publishedAt: sourceDate(row.regDate),
    };
  });
  if (requestedPage < Number(data.pages) && !items.length) throw invalid();
  return { items, pages: Number(data.pages) };
}
