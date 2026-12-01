// 기사 상태값 (기획안의 상태값과 글자 그대로)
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


// 기사 안의 사진 한 장
export interface ArticleImage {
  url: string;               // 사진 주소
  captionKo: string | null;  // 국문 캡션 (없으면 null)
  captionEn: string | null;  // 영문 캡션 (번역 전이면 null)
}

// 기사 한 개의 모양
export interface Article {
  // ── 백엔드에 이미 있는 칸 ──
  id: string;                  // UUID 문자열
  sourceUrl: string;           // 원본 기사 주소
  titleKo: string;             // 국문 제목
  bodyKo: string;              // 국문 본문
  publishedAt: string | null;  // 원본 게시일 (기간 필터용)
  createdAt: string;           // 우리 DB에 들어온 날
  updatedAt: string;           // 마지막 수정일

  // ── 아직 백엔드에 없는 칸 (번역·게시 기능 만들 때 추가 예정) ──
  subtitleKo: string | null;   // 국문 부제목 (없으면 null)
  subtitleEn: string | null;   // 영문 부제목 (번역 전이면 null)
  images: ArticleImage[];      // 사진들 (순서대로, 없으면 빈 배열 [])
  titleEn: string | null;      // 영문 제목 (번역 전이면 null)
  bodyEn: string | null;       // 영문 본문 (번역 전이면 null)
  status: ArticleStatus;
  publishedUrl: string | null; // 홈페이지 게시물 주소 (게시 전이면 null)
}

// 목록에서 쓰는 모양: 본문(bodyKo)만 뺀 기사
export type ArticleSummary = Omit<Article, "bodyKo">;