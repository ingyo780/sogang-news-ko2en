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

// AI·직제명 점검이 [확인 필요]로 표시한 항목. 해당 영문 문단·캡션 아래에 보여 준다
export interface ReviewIssue {
  id: string;
  key: string; // "text:블록ID" 또는 "image:이미지ID"
  reason: string; // 무엇을 왜 확인해야 하는지
  resolved: boolean; // 담당자가 확인 완료했는지
}

// 기사 상세: 추출·번역·검수·게시할 콘텐츠는 블록으로 관리
export interface Article {
  id: string; // UUID 문자열
  sourceUrl: string;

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
  reviewChecks: string[];
  reviewIssues: ReviewIssue[];
}

export interface Publication {
  articleId: string;
  state: "QUEUED" | "RUNNING" | "PUBLISHED" | "FAILED" | "UNKNOWN";
  phase: string;
  attempts: number;
  uploadedImages: number;
  totalImages: number;
  postId: number | null;
  publishedUrl: string | null;
  publishedAt: string | null;
  error: { code: string; message: string } | null;
}

// 기사 목록: 콘텐츠·이미지 대신 제목만 제공
export type ArticleSummary = Omit<
  Article,
  "contentBlocks" | "images" | "reviewChecks" | "reviewIssues"
> & {
  titleKo: string; // title 블록에서 추출
  titleEn: string | null;
  thumbnailUrl: string | null; // 썸네일, 메인화면을 위함
};
