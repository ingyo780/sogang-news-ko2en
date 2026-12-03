import { stringify } from 'devalue';
import { SogangArticleExtractor } from './sogang-article.extractor.js';

const sourceUrl = 'https://www.sogang.ac.kr/ko/detail/1';

// 서강대 기사 페이지처럼 __NUXT_DATA__ 안에 본문 HTML을 넣은 가짜 페이지
function page(content: string) {
  const data = stringify({
    data: { article: { data: { pkId: 1, title: '제목', content } } },
  });
  return `<script id="__NUXT_DATA__" type="application/json">${data}</script>`;
}

describe('text links', () => {
  it('keeps the address of a paragraph that is entirely one link', () => {
    const { contentBlocks, warnings } = new SogangArticleExtractor().extract(
      page(
        '<p>본문</p><p><a href="https://pnotice.sogang.ac.kr/"><strong>바로가기</strong>↗</a></p>',
      ),
      sourceUrl,
    );
    expect(contentBlocks.at(-1)).toMatchObject({
      textKo: '바로가기↗',
      href: 'https://pnotice.sogang.ac.kr/',
    });
    expect(contentBlocks.at(-2)).not.toHaveProperty('href');
    expect(warnings).not.toContain('TEXT_LINKS_FLATTENED');
  });

  it('flattens a link inside other text and warns', () => {
    const { contentBlocks, warnings } = new SogangArticleExtractor().extract(
      page('<p>문의는 <a href="https://www.sogang.ac.kr/">홈페이지</a>로</p>'),
      sourceUrl,
    );
    expect(contentBlocks.at(-1)).toEqual({
      id: expect.any(String),
      type: 'paragraph',
      textKo: '문의는 홈페이지로',
      textEn: null,
    });
    expect(warnings).toContain('TEXT_LINKS_FLATTENED');
  });
});
