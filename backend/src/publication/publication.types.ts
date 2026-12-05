export interface PublicationImage {
  id: string;
  filename: string;
  caption: string | null;
  href: string | null;
}

export interface PublicationSnapshot {
  category?: import('../articles/article-category.js').KnownCategory;
  wordpressCategoryId?: number;
  title: string;
  sourceUrl: string;
  sourceRegisteredAt: string | null;
  blocks: (
    | { type: 'subtitle' | 'paragraph'; text: string; href?: string }
    | { type: 'image'; imageId: string }
  )[];
  images: PublicationImage[];
}

export interface WordPressMedia {
  id: number;
  url: string;
}
export type MediaMap = Record<string, WordPressMedia>;
export interface WordPressPost {
  id: number;
  link: string;
  status: string;
  date_gmt?: string;
  categories?: number[];
}

export interface PublicationResponse {
  articleId: string;
  state: string;
  reviewMode: 'MANUAL' | 'SKIPPED';
  phase: string;
  attempts: number;
  uploadedImages: number;
  totalImages: number;
  postId: number | null;
  publishedUrl: string | null;
  publishedAt: string | null;
  completedAt: string | null;
  error: { code: string; message: string } | null;
}
