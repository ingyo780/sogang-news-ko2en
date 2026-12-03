import type { ArticleStatus } from '../generated/prisma/client.js';

export type ArticleContentBlock =
  | {
      id: string;
      type: 'title' | 'subtitle' | 'paragraph';
      textKo: string;
      textEn: string | null;
      href?: string; // 문단 글자 전체가 한 링크일 때만 있음
    }
  | { type: 'image'; imageId: string };

export interface ArticleImageResponse {
  id: string;
  sourceUrl: string;
  url: string;
  captionKo: string | null;
  captionEn: string | null;
  href: string | null;
}

export interface ArticleResponse {
  id: string;
  sourceUrl: string;
  contentBlocks: ArticleContentBlock[];
  images: ArticleImageResponse[];
  authorName: string | null;
  publishedAt: string | null;
  createdAt: string;
  updatedAt: string;
  status: ArticleStatus;
  publishedUrl: string | null;
  contentVersion: number;
  reviewedVersion: number | null;
  reviewedAt: string | null;
  translationInstructions: string | null;
  reviewChecks: string[];
}

export type ArticleSummaryResponse = Omit<
  ArticleResponse,
  'contentBlocks' | 'images' | 'reviewChecks'
> & {
  titleKo: string;
  titleEn: string | null;
  thumbnailUrl: string | null;
};
