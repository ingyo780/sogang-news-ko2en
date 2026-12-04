import {
  publicationSnapshot,
  renderPublication,
  sourcePublicationDate,
} from './publication-content.js';
import type { ArticleContentBlock } from '../articles/article.types.js';

const articleId = '11111111-1111-4111-8111-111111111111';
const imageId = '22222222-2222-4222-8222-222222222222';
function article() {
  return {
    id: articleId,
    sourceUrl: 'https://www.sogang.ac.kr/ko/detail/123',
    publishedAt: new Date('2026-12-01T16:00:00Z'),
    contentBlocks: [
      { id: 'title', type: 'title', textKo: '제목', textEn: 'English title' },
      { id: 'subtitle', type: 'subtitle', textKo: '부제', textEn: 'A < B' },
      {
        id: 'paragraph',
        type: 'paragraph',
        textKo: '본문',
        textEn: '<script>alert("test")</script>\nNext line',
      },
      { type: 'image', imageId },
      {
        id: 'last',
        type: 'paragraph',
        textKo: '마지막',
        textEn: 'After the image',
      },
    ] as ArticleContentBlock[],
    images: [
      {
        id: imageId,
        url: `/uploads/articles/${articleId}/${imageId}.png`,
        captionKo: '사진 설명',
        captionEn: 'First line\nSecond & last',
        href: 'https://give.sogang.ac.kr/',
      },
    ],
  };
}

describe('publication content contract', () => {
  it('preserves the source instant across Korean midnight and UTC conversion', () => {
    expect(
      sourcePublicationDate({
        sourceRegisteredAt: '2026-11-21T00:30:00+09:00',
      }),
    ).toBe('2026-11-20T15:30:00.000Z');
  });
  it.each([null, 'invalid', '2999-01-01T00:00:00Z'])(
    'blocks unusable source date %s without falling back to today',
    (value) => {
      expect(() =>
        sourcePublicationDate({ sourceRegisteredAt: value }),
      ).toThrow();
    },
  );
  it('preserves block order, captions, line breaks, links and the source date while escaping text', () => {
    const snapshot = publicationSnapshot(article());
    const html = renderPublication(snapshot, {
      [imageId]: {
        id: 77,
        url: 'http://localhost:8080/wp-content/uploads/test.png',
      },
    });
    expect(snapshot.title).toBe('English title');
    expect(html).toContain('<h2>A &lt; B</h2>');
    expect(html).toContain(
      '&lt;script&gt;alert(&quot;test&quot;)&lt;/script&gt;<br>Next line',
    );
    expect(html).not.toContain('<script>');
    expect(html).toContain(
      '<figcaption>First line<br>Second &amp; last</figcaption>',
    );
    expect(html.indexOf('<h2>')).toBeLessThan(html.indexOf('<figure>'));
    expect(html.indexOf('<figure>')).toBeLessThan(
      html.indexOf('After the image'),
    );
    expect(html).toContain('2026-12-02');
    expect(html).toContain('https://give.sogang.ac.kr/');
    expect(html).not.toContain(`/uploads/articles/${articleId}`);
  });

  it.each(['title', 'subtitle', 'paragraph'])(
    'rejects missing English in %s',
    (type) => {
      const source = article();
      source.contentBlocks = source.contentBlocks.map((block) =>
        block.type === type ? { ...block, textEn: null } : block,
      );
      expect(() => publicationSnapshot(source)).toThrow('영문 번역');
    },
  );

  it('requires translated captions only when an original caption exists', () => {
    const source = article();
    source.images[0].captionEn = '';
    expect(() => publicationSnapshot(source)).toThrow('캡션');
    source.images[0].captionKo = '';
    expect(publicationSnapshot(source).images[0].caption).toBeNull();
  });

  it('links a paragraph whose whole text was a link in the original', () => {
    const source = article();
    source.contentBlocks[4] = {
      id: 'last',
      type: 'paragraph',
      textKo: '유출항목 확인 바로가기↗',
      textEn: 'Check what data was exposed ↗',
      href: 'https://pnotice.sogang.ac.kr/',
    };
    const snapshot = publicationSnapshot(source);
    const html = renderPublication(snapshot, {
      [imageId]: {
        id: 77,
        url: 'http://localhost:8080/wp-content/uploads/test.png',
      },
    });
    expect(html).toContain(
      '<p><a href="https://pnotice.sogang.ac.kr/" rel="noopener noreferrer">Check what data was exposed ↗</a></p>',
    );
    expect(snapshot.blocks[0]).not.toHaveProperty('href');
    const unsafe = article();
    unsafe.contentBlocks[4] = {
      ...source.contentBlocks[4],
      href: 'javascript:alert(1)',
    } as ArticleContentBlock;
    expect(() => publicationSnapshot(unsafe)).toThrow();
  });

  it('rejects missing images, foreign storage paths and unsafe links', () => {
    const source = article();
    source.images = [];
    expect(() => publicationSnapshot(source)).toThrow();
    const foreign = article();
    foreign.images[0].url = '/uploads/other.png';
    expect(() => publicationSnapshot(foreign)).toThrow();
    const unsafe = article();
    unsafe.images[0].href = 'javascript:alert(1)';
    expect(() => publicationSnapshot(unsafe)).toThrow();
  });
});
