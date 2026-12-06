import {
  BadGatewayException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { load } from 'cheerio';
import { parse } from 'devalue';
import { isTag, isText } from 'domhandler';
import type { AnyNode } from 'domhandler';
import type { ArticleContentBlock } from '../articles/article.types.js';
import { isContentBlocks } from '../articles/validation/content-blocks.validator.js';
import type { ExtractedArticle, ExtractedImage } from './collection.types.js';
import { allowedSourceUrl, resolveArticleLink } from './sogang-url.js';

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

const normalized = (text: string) =>
  text
    .normalize('NFKC')
    .replace(/[\p{P}\p{Z}\s]/gu, '')
    .toLowerCase();

interface TextSegment {
  type: 'text';
  text: string;
  centered: boolean;
  bold: boolean;
  fontSize: number;
  href: string | null; // 문단 글자 전체가 한 링크 안에 있을 때만 그 주소
}
type Segment = TextSegment | { type: 'image'; image: ExtractedImage };
interface Context {
  centered: boolean;
  bold: boolean;
  fontSize: number;
  href: string | null;
}

@Injectable()
export class SogangArticleExtractor {
  extract(
    html: Buffer | string,
    sourceUrl: string,
    textOnly = false,
  ): ExtractedArticle {
    const $ =
      typeof html === 'string' ? load(html) : load(html.toString('utf8'));
    const serialized = $('script#__NUXT_DATA__').text();
    if (!serialized) throw this.unsupported();
    let root: unknown;
    try {
      const identity = (value: unknown) => value;
      root = parse(serialized, {
        Reactive: identity,
        ShallowReactive: identity,
        Ref: identity,
        ShallowRef: identity,
        EmptyRef: () => undefined,
        EmptyShallowRef: () => undefined,
      }) as unknown;
    } catch {
      throw this.unsupported();
    }
    if (!isRecord(root) || !isRecord(root.data)) throw this.unsupported();
    const expectedId = sourceUrl.split('/').at(-1)!;
    const source = Object.values(root.data)
      .flatMap((entry) =>
        isRecord(entry) && isRecord(entry.data) ? [entry.data] : [],
      )
      .find(
        (entry) =>
          (typeof entry.pkId === 'number' || typeof entry.pkId === 'string') &&
          String(entry.pkId) === expectedId,
      );
    if (!source)
      throw new NotFoundException({
        code: 'ARTICLE_SOURCE_NOT_FOUND',
        message: '원본 기사 데이터를 찾을 수 없습니다.',
      });
    if (
      typeof source.content !== 'string' ||
      !source.content.trim() ||
      typeof source.title !== 'string' ||
      !source.title.trim()
    )
      throw this.unsupported();

    const warnings: string[] = [];
    const { contentBlocks, images } = this.parseBody(
      source.content,
      source.title,
      sourceUrl,
      warnings,
      textOnly,
    );
    const registeredAt =
      typeof source.regDate === 'string' ? source.regDate : null;
    const publishedAt = this.parseDate(registeredAt);
    if (!publishedAt) warnings.push('SOURCE_DATE_MISSING_OR_INVALID');
    const author = [
      source.displayName,
      source.userName,
      source.userNickName,
    ].find(
      (value): value is string => typeof value === 'string' && !!value.trim(),
    );
    return {
      sourceUrl,
      sourceArticleId: expectedId,
      sourceBoardId:
        typeof source.configPkId === 'number' ||
        typeof source.configPkId === 'string'
          ? String(source.configPkId)
          : null,
      sourceTitle: source.title,
      sourceRegisteredAt: registeredAt,
      sourceHtml: source.content,
      authorName: author?.trim() ?? null,
      publishedAt,
      contentBlocks,
      images,
      warnings,
    };
  }

  private parseBody(
    html: string,
    sourceTitle: string,
    sourceUrl: string,
    warnings: string[],
    textOnly: boolean,
  ) {
    const $ = load(html, null, false);
    if (textOnly) {
      $(
        'table, iframe, video, audio, object, embed, canvas, picture, img, svg, template',
      ).remove();
      warnings.push('TEXT_ONLY_COLLECTION');
    } else if ($('table, iframe, video, audio').length)
      throw this.mediaUnsupported(
        '표·동영상 등이 포함되어 일반 수집을 완료할 수 없습니다.',
      );
    $('script, style, noscript').remove();
    const segments: Segment[] = [];
    let text = '';
    let centered = true;
    let bold = true;
    let fontSize = 0;
    // 아직 글자 없음: undefined, 글자가 모두 같은 링크 안: 그 주소, 섞임: null
    let linkHref: string | null | undefined;
    let hasLinkedText = false;
    const flush = () => {
      const cleaned = text
        .replace(/\u00a0/gu, ' ')
        .replace(/[ \t]+\n/gu, '\n')
        .replace(/\n[ \t]+/gu, '\n')
        .trim();
      if (cleaned) {
        const href = linkHref ?? null;
        // 문장 중간 링크는 아직 보존하지 못하므로 경고만 남긴다
        if (hasLinkedText && !href) warnings.push('TEXT_LINKS_FLATTENED');
        segments.push({
          type: 'text',
          text: cleaned,
          centered,
          bold,
          fontSize,
          href,
        });
      }
      text = '';
      centered = true;
      bold = true;
      fontSize = 0;
      linkHref = undefined;
      hasLinkedText = false;
    };
    const blockTags = new Set([
      'p',
      'div',
      'section',
      'article',
      'li',
      'h1',
      'h2',
      'h3',
      'h4',
      'h5',
      'h6',
      'figcaption',
      'blockquote',
    ]);
    const visit = (node: AnyNode, parent: Context) => {
      if (isText(node)) {
        const value = node.data.replace(/[\t\r\n]+/gu, ' ');
        text += value;
        if (value.trim()) {
          centered &&= parent.centered;
          bold &&= parent.bold;
          fontSize = Math.max(fontSize, parent.fontSize);
          if (parent.href) hasLinkedText = true;
          linkHref =
            linkHref === undefined || linkHref === parent.href
              ? parent.href
              : null;
        }
        return;
      }
      if (!isTag(node)) return;
      if (blockTags.has(node.name)) flush();
      const style = node.attribs.style ?? '';
      const align = /text-align\s*:\s*([a-z]+)/iu
        .exec(style)?.[1]
        ?.toLowerCase();
      const size = /font-size\s*:\s*([\d.]+)(px|pt)/iu.exec(style);
      const context: Context = {
        centered: align ? align === 'center' : parent.centered,
        bold:
          ['strong', 'b'].includes(node.name) ||
          /font-weight\s*:\s*(?:bold|[7-9]00)/iu.test(style) ||
          parent.bold,
        fontSize: size
          ? Number(size[1]) * (size[2].toLowerCase() === 'pt' ? 4 / 3 : 1)
          : parent.fontSize,
        href: textOnly
          ? null
          : node.name === 'a'
            ? resolveArticleLink(node.attribs.href, sourceUrl)
            : parent.href,
      };
      if (node.name === 'br') {
        text += '\n';
        return;
      }
      if (node.name === 'img') {
        const src = node.attribs.src || node.attribs['data-src'];
        if (!src)
          throw this.mediaUnsupported('기사의 이미지 주소를 찾을 수 없습니다.');
        // Some editor exports retain the author's temporary local image next
        // to its uploaded copy. It cannot be downloaded by any site visitor.
        if (/^\s*file:/iu.test(src)) {
          warnings.push('LOCAL_IMAGE_REFERENCE_SKIPPED');
          return;
        }
        flush();
        const resolved = resolveArticleLink(src, sourceUrl);
        if (!resolved)
          throw this.mediaUnsupported(
            '기사 이미지가 지원하지 않는 주소를 사용합니다.',
          );
        let address: string;
        try {
          address = allowedSourceUrl(resolved, 'image').toString();
        } catch {
          throw this.mediaUnsupported(
            '기사 이미지가 지원하지 않는 주소를 사용합니다.',
          );
        }
        segments.push({
          type: 'image',
          image: {
            id: randomUUID(),
            sourceUrl: address,
            captionKo: null,
            captionEn: null,
            href: context.href,
          },
        });
        return;
      }
      for (const child of node.children) visit(child, context);
      if (blockTags.has(node.name)) flush();
    };
    for (const node of $.root().contents().toArray())
      visit(node, { centered: false, bold: false, fontSize: 0, href: null });
    flush();

    // Match a leading title against the source metadata, including titles split across paragraphs.
    const leading: TextSegment[] = [];
    for (const segment of segments) {
      if (
        segment.type !== 'text' ||
        !segment.centered ||
        /^[-–—▲]/u.test(segment.text)
      )
        break;
      if (!segment.bold && segment.fontSize < 19) break;
      leading.push(segment);
      if (leading.length === 8) break;
    }
    let titleCount = 0;
    for (let count = 1; count <= leading.length; count++) {
      if (
        normalized(
          leading
            .slice(0, count)
            .map((segment) => segment.text)
            .join(''),
        ).includes(normalized(sourceTitle))
      ) {
        titleCount = count;
        break;
      }
    }
    if (!titleCount && leading.length) {
      titleCount = 1;
      warnings.push('TITLE_CLASSIFICATION_UNCERTAIN');
    }
    const contentBlocks: ArticleContentBlock[] = [
      {
        id: randomUUID(),
        type: 'title',
        textKo: titleCount
          ? leading
              .slice(0, titleCount)
              .map((segment) => segment.text)
              .join('\n')
          : sourceTitle.trim(),
        textEn: null,
      },
    ];
    const images: ExtractedImage[] = [];
    let beforeFirstImage = true;
    let captionImage: ExtractedImage | null = null;
    const titleFontSize = leading[0]?.fontSize ?? 20;
    for (const segment of segments.slice(titleCount)) {
      if (segment.type === 'image') {
        beforeFirstImage = false;
        images.push(segment.image);
        contentBlocks.push({ type: 'image', imageId: segment.image.id });
        captionImage = segment.image;
        continue;
      }
      if (captionImage && segment.text.startsWith('▲')) {
        captionImage.captionKo = captionImage.captionKo
          ? `${captionImage.captionKo}\n${segment.text}`
          : segment.text;
        continue;
      }
      if (
        captionImage?.captionKo &&
        segment.centered &&
        segment.bold &&
        /^[（(]/u.test(segment.text)
      ) {
        captionImage.captionKo += `\n${segment.text}`;
        continue;
      }
      if (captionImage && segment.centered && segment.bold)
        warnings.push('CAPTION_CLASSIFICATION_UNCERTAIN');
      captionImage = null;
      const subtitle =
        beforeFirstImage &&
        segment.centered &&
        (/^[-–—].+[-–—]$/u.test(segment.text) ||
          (segment.fontSize > 0 &&
            segment.fontSize < titleFontSize &&
            segment.text.length <= 500));
      contentBlocks.push({
        id: randomUUID(),
        type: subtitle ? 'subtitle' : 'paragraph',
        textKo: segment.text,
        textEn: null,
        ...(segment.href ? { href: segment.href } : {}),
      });
    }
    if (images.length > 30)
      throw this.mediaUnsupported(
        '기사 이미지가 지원하는 개수(30장)를 초과했습니다.',
      );
    const hasBody = contentBlocks.some(
      (block) =>
        block.type === 'paragraph' &&
        (!textOnly ||
          (/\p{L}|\p{N}/u.test(block.textKo) &&
            normalized(block.textKo) !== normalized(sourceTitle))),
    );
    if (!hasBody) {
      if (textOnly)
        throw new BadGatewayException({
          code: 'TEXT_ONLY_NO_BODY',
          message:
            '이미지·표·동영상 등을 제외하니 번역할 본문 텍스트가 없습니다.',
        });
      throw this.unsupported();
    }
    if (!isContentBlocks(contentBlocks)) throw this.unsupported();
    return { contentBlocks, images };
  }

  private parseDate(raw: string | null): string | null {
    if (!raw || !/^\d{14}$/u.test(raw)) return null;
    const parts = [
      raw.slice(0, 4),
      raw.slice(4, 6),
      raw.slice(6, 8),
      raw.slice(8, 10),
      raw.slice(10, 12),
      raw.slice(12, 14),
    ].map(Number);
    const naive = new Date(
      Date.UTC(parts[0], parts[1] - 1, parts[2], parts[3], parts[4], parts[5]),
    );
    if (
      [
        naive.getUTCFullYear(),
        naive.getUTCMonth() + 1,
        naive.getUTCDate(),
        naive.getUTCHours(),
        naive.getUTCMinutes(),
        naive.getUTCSeconds(),
      ].some((part, index) => part !== parts[index])
    )
      return null;
    return new Date(naive.getTime() - 9 * 60 * 60 * 1000).toISOString();
  }

  private unsupported() {
    return new BadGatewayException({
      code: 'SOURCE_STRUCTURE_UNSUPPORTED',
      message: '기사 구조를 자동으로 추출할 수 없습니다. 원문을 확인해 주세요.',
    });
  }

  private mediaUnsupported(message: string) {
    return new BadGatewayException({
      code: 'COLLECTION_TEXT_ONLY_AVAILABLE',
      message,
    });
  }
}
