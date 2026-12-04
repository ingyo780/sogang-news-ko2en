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
  it('regression 550506: skips editor-local images and preserves uploaded images, captions and paragraphs', () => {
    const { contentBlocks, images, warnings } =
      new SogangArticleExtractor().extract(
        page(
          '<p>연구 본문</p><p><img src="/dataview/board/58/photo1.jpg"></p><p>▲ 연구팀</p>' +
            '<p>계속되는 본문</p><p><img src="file:///C:\\Users\\SOGANG\\AppData\\Local\\Temp\\tmp184C.jpg">' +
            '<img src="/dataview/board/58/photo2.png"></p><p>▲ 연구 결과</p>',
        ),
        sourceUrl,
      );
    expect(images).toHaveLength(2);
    expect(images.map((image) => image.captionKo)).toEqual([
      '▲ 연구팀',
      '▲ 연구 결과',
    ]);
    expect(
      contentBlocks
        .filter((block) => block.type === 'paragraph')
        .map((block) => block.textKo),
    ).toEqual(['연구 본문', '계속되는 본문']);
    expect(warnings).toContain('LOCAL_IMAGE_REFERENCE_SKIPPED');
    expect(
      contentBlocks.filter((block) => block.type === 'image'),
    ).toHaveLength(2);
  });
  it('does not split a paragraph around a skipped local image', () => {
    const article = new SogangArticleExtractor().extract(
      page('<p>앞 문장<img src="file:///C:/Temp/image.jpg"> 뒤 문장</p>'),
      sourceUrl,
    );
    expect(article.contentBlocks.at(-1)).toMatchObject({
      type: 'paragraph',
      textKo: '앞 문장 뒤 문장',
    });
  });
  it('continues rejecting non-local unsupported image schemes', () => {
    expect(() =>
      new SogangArticleExtractor().extract(
        page('<p>본문</p><img src="javascript:alert(1)">'),
        sourceUrl,
      ),
    ).toThrow();
  });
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
