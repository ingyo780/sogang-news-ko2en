import {
  collectionRange,
  parseSourceList,
  sourceDate,
  sourceListUrl,
} from './source-list.js';
import { allowedSourceUrl } from './sogang-url.js';
function page(list: unknown[], pages = 1, pageNum = 1) {
  return Buffer.from(JSON.stringify({ data: { list, pages, pageNum } }));
}
describe('period collection source contract', () => {
  it('uses inclusive Korean calendar days across UTC midnight', () => {
    const range = collectionRange('2026-12-02', '2026-12-02');
    expect(range.from).toBe(Date.parse('2026-12-01T15:00:00Z'));
    expect(range.until).toBe(Date.parse('2026-12-02T15:00:00Z'));
    expect(sourceDate('20261202235959')).toBe('2026-12-02T14:59:59.000Z');
    expect(sourceDate('20260230010101')).toBeNull();
    expect(() => collectionRange('2026-02-30', '2026-03-01')).toThrow();
    expect(() => collectionRange('2026-12-03', '2026-12-01')).toThrow();
  });
  it('reads the verified public list contract and retains unknown dates for explicit review', () => {
    const result = parseSourceList(
      page(
        [
          {
            pkId: 123,
            title: '<b>Research &amp; news</b>',
            configId: 58,
            regDate: '20261202000000',
          },
          {
            pkId: 124,
            title: 'Unknown date',
            configId: 58,
            regDate: 'invalid',
          },
        ],
        2,
      ),
      'RESEARCH',
      1,
    );
    expect(result.pages).toBe(2);
    expect(result.items[0]).toMatchObject({
      category: 'RESEARCH',
      sourceId: '123',
      titleKo: 'Research & news',
      publishedAt: '2026-12-01T15:00:00.000Z',
    });
    expect(result.items[1].publishedAt).toBeNull();
  });
  it('rejects wrong boards, changed pagination and unbounded or arbitrary network endpoints', () => {
    expect(() =>
      parseSourceList(
        page([
          {
            pkId: 1,
            title: 'Wrong board',
            configId: 143,
            regDate: '20261202000000',
          },
        ]),
        'RESEARCH',
        1,
      ),
    ).toThrow();
    expect(() => parseSourceList(page([], 2, 2), 'RESEARCH', 1)).toThrow();
    expect(() => parseSourceList(page([], 2, 1), 'RESEARCH', 1)).toThrow();
    expect(allowedSourceUrl(sourceListUrl('NEWS', 1), 'list').hostname).toBe(
      'www.sogang.ac.kr',
    );
    expect(() =>
      allowedSourceUrl(
        sourceListUrl('NEWS', 1) + '&url=http://localhost',
        'list',
      ),
    ).toThrow();
    expect(() =>
      allowedSourceUrl(
        'https://www.sogang.ac.kr/api/api/v1/admin/postDelete/1',
        'list',
      ),
    ).toThrow();
  });
});
