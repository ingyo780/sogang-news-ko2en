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

// AI가 [확인 필요]로 표시한 항목. 검토 화면에서 해당 영문 문단·캡션 옆에 보여 준다
export type ReviewIssue = {
  id: string;
  key: string; // 'text:블록ID' 또는 'image:이미지ID'
  reason: string; // 무엇을 왜 확인해야 하는지 (한국어 한 문장)
  resolved: boolean;
};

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
  reviewIssues: ReviewIssue[];
}

export type ArticleSummaryResponse = Omit<
  ArticleResponse,
  'contentBlocks' | 'images' | 'reviewChecks' | 'reviewIssues'
> & {
  titleKo: string;
  titleEn: string | null;
  thumbnailUrl: string | null;
};
