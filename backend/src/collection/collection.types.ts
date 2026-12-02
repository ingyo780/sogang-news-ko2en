import type {
  ArticleContentBlock,
  ArticleResponse,
} from '../articles/article.types.js';

export interface ExtractedImage {
  id: string;
  sourceUrl: string;
  captionKo: string | null;
  captionEn: null;
  href: string | null;
}

export interface ExtractedArticle {
  sourceUrl: string;
  sourceArticleId: string;
  sourceBoardId: string | null;
  sourceTitle: string;
  sourceRegisteredAt: string | null;
  sourceHtml: string;
  authorName: string | null;
  publishedAt: string | null;
  contentBlocks: ArticleContentBlock[];
  images: ExtractedImage[];
  warnings: string[];
}

export interface CollectionResult {
  article: ArticleResponse;
  created: boolean;
}
