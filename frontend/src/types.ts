import type {
  ReviewEntity,
  ReviewIssue,
} from "../../backend/src/review/entity-operations.ts";
export type {
  ReviewEntity,
  ReviewIssue,
} from "../../backend/src/review/entity-operations.ts";

// 기사 처리 상태
export type ArticleStatus =
  | "COLLECTED"
  | "TRANSLATING"
  | "TRANSLATION_FAILED"
  | "NEEDS_CONFIRMATION"
  | "IN_REVIEW"
  | "APPROVED"
  | "REJECTED"
  | "PUBLISHING"
  | "PUBLISHED"
  | "UPLOAD_FAILED"
  | "UPLOAD_UNKNOWN";

// 이미지 파일·캡션
export interface ArticleImage {
  id: string;
  sourceUrl: string; // 원본 이미지 주소
  url: string; // 우리 서버에 저장한 이미지 주소
  captionKo: string | null; // 여러 줄이면 \n으로 구분
  captionEn: string | null;
  href: string | null; // 클릭 시 이동할 주소
}

// 배열 순서가 실제 게시 순서
export type ArticleContentBlock =
  | {
      id: string;
      type: "title" | "subtitle" | "paragraph";
      textKo: string; // 줄바꿈은 \n으로 표현
      textEn: string | null;
      href?: string; // 원문에서 문단 글자 전체가 한 링크였을 때만 있음
    }
  | {
      type: "image";
      imageId: string; // images의 id와 연결
    };

// 기사 상세: 추출·번역·검수·게시할 콘텐츠는 블록으로 관리
export interface Article {
  translationProvider?: string | null;
  translationModel?: string | null;
  translatedAt?: string | null;
  id: string; // UUID 문자열
  sourceUrl: string;
  sourceBoardId: string | null;
  category: ArticleCategory;

  contentBlocks: ArticleContentBlock[];
  images: ArticleImage[];

  authorName: string | null; // 원문 작성자 또는 게시 부서
  publishedAt: string | null; // 원문 등록 일시
  createdAt: string;
  updatedAt: string;

  status: ArticleStatus;
  publishedUrl: string | null;
  contentVersion: number;
  reviewedVersion: number | null;
  reviewedAt: string | null;
  translationInstructions: string | null;
  reviewIssues: ReviewIssue[];
  reviewEntities?: ReviewEntity[];
}

export type ArticleCategory = "NEWS" | "PEOPLE" | "RESEARCH" | "UNKNOWN";
export type CollectionBatchState =
  | "DISCOVERING"
  | "READY"
  | "COLLECTING"
  | "COMPLETED"
  | "PARTIAL"
  | "FAILED"
  | "CANCELLED";
export interface CollectionBatchSummary {
  id: string;
  startDate: string;
  endDate: string;
  categories: ArticleCategory[];
  state: CollectionBatchState;
  createdAt: string;
}
export interface CollectionBatchItem {
  sourceId: string;
  sourceUrl: string;
  titleKo: string;
  category: ArticleCategory;
  publishedAt: string | null;
  state:
    "PENDING" | "RUNNING" | "EXTRACTED" | "DATABASE" | "FAILED" | "SKIPPED";
  articleId: string | null;
  errorCode: string | null;
  errorMessage: string | null;
  canCollectTextOnly?: boolean;
  article: ArticleSummary | null;
}
export interface CollectionBatch extends CollectionBatchSummary {
  cancelRequested: boolean;
  discoveryComplete: boolean;
  scannedPages: number;
  total: number;
  counts: Partial<Record<CollectionBatchItem["state"], number>>;
  error: { code: string; message: string } | null;
  items: CollectionBatchItem[];
  nextCursor: string | null;
}

export interface Publication {
  articleId: string;
  state: "QUEUED" | "RUNNING" | "PUBLISHED" | "FAILED" | "UNKNOWN";
  reviewMode: "MANUAL" | "SKIPPED";
  phase: string;
  attempts: number;
  uploadedImages: number;
  totalImages: number;
  postId: number | null;
  publishedUrl: string | null;
  publishedAt: string | null;
  error: { code: string; message: string } | null;
  completedAt?: string | null;
}

export interface AutomaticPublicationBatch {
  translationProvider?: string | null;
  translationModel?: string | null;
  waitingForCredentials?: boolean;
  id: string;
  reviewMode: "SKIPPED";
  createdAt: string;
  completed: boolean;
  items: {
    articleId: string;
    title: string;
    state:
      | "QUEUED"
      | "RUNNING"
      | "PUBLISHING"
      | "PUBLISHED"
      | "FAILED"
      | "UNKNOWN"
      | "WAITING_CREDENTIALS";
    publishedUrl: string | null;
    error: { code: string; message: string | null } | null;
  }[];
}

export interface CollectionHistoryItem {
  article: ArticleSummary;
  firstCollectedAt: string;
  lastCollectedAt: string | null;
  collectionOrigin: "extracted" | "database" | "legacy";
}

// 기사 목록: 콘텐츠·이미지 대신 제목만 제공
export type ArticleSummary = Omit<
  Article,
  "contentBlocks" | "images" | "reviewIssues" | "reviewEntities"
> & {
  titleKo: string; // title 블록에서 추출
  titleEn: string | null;
  thumbnailUrl: string | null; // 썸네일, 메인화면을 위함
};

export type CollectedArticle = ArticleSummary & {
  collectionOrigin: "extracted" | "database";
};
