export type ErrorContext =
  "collection" | "history" | "translation" | "review" | "publication";
export type RecoveryAction =
  | "retry"
  | "refresh"
  | "review"
  | "publication"
  | "source-date"
  | "category"
  | "none";
export type ErrorGuide = {
  title: string;
  instruction: string;
  action: RecoveryAction;
  label?: string;
};
const guide = (
  title: string,
  instruction: string,
  action: RecoveryAction = "none",
  label?: string,
): ErrorGuide => ({ title, instruction, action, label });
export const errorGuides: Record<string, ErrorGuide> = {};
function register(codes: string[], value: ErrorGuide) {
  for (const code of codes) errorGuides[code] = value;
}
register(
  ["ARTICLE_CATEGORY_MISSING"],
  guide(
    "원문 기사 분류를 확인해 주세요",
    "원문이 서강 뉴스·서강 피플·연구 성과 중 어디에 속하는지 확인해 지정하세요. 분류 변경 후 다시 전체 확인 완료해야 합니다.",
    "category",
    "기사 분류 확인",
  ),
);
register(
  ["WORDPRESS_CATEGORY_MISSING"],
  guide(
    "게시 카테고리 설정을 확인해 주세요",
    "관리자에게 WordPress의 서강 뉴스·서강 피플·연구 성과 카테고리 연결을 요청하세요. 설정 후 기존 게시 작업을 확인하고 재시도하세요.",
  ),
);
register(
  ["WORDPRESS_CATEGORY_MISMATCH"],
  guide(
    "게시된 글의 분류를 확인해 주세요",
    "관리자에게 기존 WordPress 글의 분류를 대조·수정하도록 요청한 뒤 게시 결과 확인을 사용하세요.",
    "publication",
    "게시 결과 확인",
  ),
);
register(
  [
    "SOURCE_LIST_INVALID",
    "COLLECTION_BATCH_FAILED",
    "COLLECTION_BATCH_STATE_CHANGED",
    "COLLECTION_BATCH_NOT_FOUND",
  ],
  guide(
    "기간 수집 상태를 확인해 주세요",
    "최신 상태를 조회하세요. 목록 조회가 실패하면 이어서 재시도하고, 추출 실패는 실패·남은 추출 재개를 사용하세요. 완료된 기사는 유지됩니다.",
    "refresh",
    "수집 상태 확인",
  ),
);
register(
  [
    "SOURCE_CATEGORY_CONFLICT",
    "SOURCE_DATE_UNVERIFIABLE",
    "COLLECTION_DATE_CHANGED",
  ],
  guide(
    "원문 정보를 확인해 주세요",
    "원문 목록과 기사의 분류·게시일을 확인하세요. 날짜를 판단할 수 없는 기사는 기간 추출에서 제외됩니다. 이미 저장된 기사는 수집 이력에서 확인할 수 있습니다.",
  ),
);
register(
  ["COLLECTION_RANGE_INVALID"],
  guide(
    "수집 기간을 확인해 주세요",
    "시작일·종료일을 올바른 날짜로 입력하세요. 종료일은 시작일과 같거나 이후여야 합니다.",
  ),
);
register(
  ["INVALID_ARTICLE_URL", "SOURCE_URL_NOT_ALLOWED", "ARTICLE_SOURCE_NOT_FOUND"],
  guide(
    "기사 주소를 확인해 주세요",
    "접근할 수 있는 서강대 원문 상세 주소를 입력하세요. 원문을 열 수 없으면 텍스트만 수집해도 가져올 수 없습니다.",
  ),
);
register(
  ["COLLECTION_TEXT_ONLY_AVAILABLE"],
  guide(
    "일부 요소를 수집할 수 없습니다",
    "텍스트만 수집을 선택하면 이미지·표·동영상과 링크 주소를 제외하고 제목과 본문을 가져옵니다.",
    "retry",
    "수집 다시 시도",
  ),
);
register(
  ["TEXT_ONLY_NO_BODY", "TEXT_ONLY_SOURCE_UNAVAILABLE"],
  guide(
    "텍스트만 수집하지 못했습니다",
    "원문에 접근할 수 있고 번역할 본문이 있는지 확인하세요. 원문을 수정할 수 없다면 이 기사는 수집에서 제외해 주세요.",
  ),
);
register(
  [
    "SOURCE_STRUCTURE_UNSUPPORTED",
    "EXTRACTED_ARTICLE_INVALID",
    "SOURCE_CONTENT_TYPE_INVALID",
    "SOURCE_EMPTY",
    "SOURCE_REDIRECT_FAILED",
  ],
  guide(
    "원문을 추출하지 못했습니다",
    "원문이 정상적으로 열리는지 확인하세요. 반복되면 오류 정보를 복사해 관리자에게 전달하세요.",
  ),
);
register(
  [
    "SOURCE_TIMEOUT",
    "SOURCE_REQUEST_FAILED",
    "COLLECTION_BUSY",
    "IMAGE_BATCH_TIMEOUT",
  ],
  guide(
    "수집 요청을 완료하지 못했습니다",
    "잠시 후 같은 URL로 다시 가져오세요. 이미 저장된 기사는 DB에서 불러옵니다.",
    "retry",
    "수집 재시도",
  ),
);
register(
  ["COLLECTION_SAVE_UNKNOWN", "COLLECTION_HISTORY_SAVE_FAILED"],
  guide(
    "기존 저장 결과를 확인해야 합니다",
    "같은 URL로 다시 조회하세요. 저장된 기사가 있으면 재사용하며 중복으로 생성하지 않습니다.",
    "retry",
    "같은 URL로 조회",
  ),
);
register(
  ["DATABASE_UNAVAILABLE"],
  guide(
    "DB 연결을 확인해 주세요",
    "새 작업을 반복해서 요청하기 전에 연결을 확인하세요. 저장 요청 중 발생했다면 최신 상태를 조회해 저장 여부를 먼저 확인하세요.",
    "refresh",
    "다시 조회",
  ),
);
register(
  ["PUBLISHING_DISABLED", "WORDPRESS_AUTH_FAILED"],
  guide(
    "관리자 설정 확인이 필요합니다",
    "관리자에게 번역 연결 또는 게시 계정·권한 설정을 확인해 달라고 요청하세요. 오류 정보를 복사해 전달할 수 있습니다.",
  ),
);
register(
  [
    "TRANSLATION_NOT_CONFIGURED",
    "TRANSLATION_CREDENTIAL_EXPIRED",
    "TRANSLATION_INVALID_KEY",
    "TRANSLATION_PERMISSION_DENIED",
  ],
  guide(
    "번역 API 연결을 확인해 주세요",
    "기사 수집 화면 상단에서 사용할 서비스의 API 키를 연결하고 모델 설정을 적용하세요. 저장된 번역은 계속 검토할 수 있습니다.",
  ),
);
register(
  ["TRANSLATION_QUOTA_EXCEEDED"],
  guide(
    "API 잔액·할당량을 확인해 주세요",
    "선택한 서비스의 API 계정에서 잔액과 사용 한도를 확인한 뒤 다시 실행하세요. 다른 서비스를 사용하려면 수집 화면에서 직접 연결해 주세요.",
  ),
);
register(
  ["TRANSLATION_DAILY_QUOTA_EXCEEDED"],
  guide(
    "선택한 모델의 일일 사용 한도에 도달했습니다",
    "같은 요청을 반복해도 일일 한도는 늘어나지 않습니다. AI 서비스에서 한도 초기화 시간을 확인한 뒤 다시 시도하거나, 수집 화면에서 다른 지원 모델을 선택해 주세요.",
    "refresh",
    "번역 상태 확인",
  ),
);
register(
  ["TRANSLATION_RATE_LIMITED"],
  guide(
    "모델 요청 한도에 도달했습니다",
    "잠시 기다린 뒤 저장된 기사 상태를 확인하고 다시 실행하세요.",
    "refresh",
    "기사 상태 확인",
  ),
);
register(
  [
    "TRANSLATION_MODEL_UNAVAILABLE",
    "TRANSLATION_NO_SUPPORTED_MODELS",
    "TRANSLATION_REQUEST_REJECTED",
  ],
  guide(
    "번역 모델을 확인해 주세요",
    "수집 화면에서 API 키를 다시 확인하고 사용 가능한 세부 모델을 다시 선택하세요.",
  ),
);
register(
  ["TRANSLATION_TIMEOUT"],
  guide(
    "모델 응답 시간이 초과되었습니다",
    "현재 저장된 번역 결과와 기사 상태를 먼저 확인한 뒤 다시 시도해 주세요.",
    "refresh",
    "기사 상태 확인",
  ),
);
register(
  ["TRANSLATION_INVALID_RESPONSE"],
  guide(
    "AI 번역 응답 검증에 실패했습니다",
    "AI가 반환한 번역문 또는 명칭·검토 정보가 저장 기준과 일치하지 않습니다. 저장된 상태를 확인한 뒤 다시 번역하거나 수집 화면에서 다른 지원 모델을 선택해 주세요.",
    "refresh",
    "번역 상태 확인",
  ),
);
register(
  ["TRANSLATION_INCOMPLETE"],
  guide(
    "번역 응답이 완성되지 않았습니다",
    "일부 항목이 누락되었거나 모델 응답이 중단·거절되었습니다. 저장된 기사 상태를 확인한 뒤 다시 번역해 주세요.",
    "refresh",
    "번역 상태 확인",
  ),
);
register(
  ["TRANSLATION_SERVICE_UNAVAILABLE"],
  guide(
    "번역 서비스가 일시적으로 응답하지 못했습니다",
    "선택한 AI 서비스에서 일시적인 장애가 발생했습니다. 저장된 번역 상태를 확인하고 잠시 후 다시 시도해 주세요. 계속되면 수집 화면에서 다른 모델을 선택할 수 있습니다.",
    "refresh",
    "번역 상태 확인",
  ),
);
register(
  ["TRANSLATION_API_FAILED"],
  guide(
    "번역 서비스 요청을 완료하지 못했습니다",
    "선택한 서비스의 응답 또는 연결 상태를 확인하지 못했습니다. 저장된 기사 상태를 먼저 확인하고 잠시 후 다시 시도해 주세요.",
    "refresh",
    "번역 상태 확인",
  ),
);
register(
  [
    "ARTICLE_CHANGED",
    "ARTICLE_TRANSLATION_CHANGED",
    "ARTICLE_NOT_REVIEWABLE",
    "REVIEW_ISSUE_INVALID",
  ],
  guide(
    "최신 기사와 비교해 주세요",
    "현재 초안을 유지한 채 최신 버전을 확인하세요. 다른 화면의 수정 내용을 확인한 뒤 작업을 이어가세요.",
    "refresh",
    "최신 내용 확인",
  ),
);
register(
  [
    "REVIEW_ISSUES_UNRESOLVED",
    "REVIEW_ENTITY_INCONSISTENT",
    "REVIEW_ENTITY_INVALID",
    "REVIEW_EDIT_INVALID",
    "ARTICLE_NOT_READY_TO_PUBLISH",
    "ARTICLE_NOT_APPROVED",
    "ARTICLE_REVIEW_REQUIRED",
  ],
  guide(
    "검토할 항목이 남아 있습니다",
    "번역 누락·명칭 표기·확인 필요 항목을 검토하고 전체 확인 완료를 눌러 주세요.",
    "review",
    "검토 화면 열기",
  ),
);
register(
  [
    "SOURCE_PUBLICATION_DATE_MISSING",
    "SOURCE_PUBLICATION_DATE_INVALID",
    "SOURCE_PUBLICATION_DATE_FUTURE",
  ],
  guide(
    "한국어 원문의 게시일을 확인해 주세요",
    "원문 페이지에서 게시일을 확인해 입력하세요. 날짜를 고친 뒤 다시 전체 확인 완료해야 게시할 수 있습니다.",
    "source-date",
    "원문 게시일 확인",
  ),
);
register(
  [
    "PUBLICATION_RESULT_UNKNOWN",
    "PUBLICATION_RESULT_UNRESOLVED",
    "PUBLICATION_INTERRUPTED",
    "WORDPRESS_CONNECTION_FAILED",
    "WORDPRESS_RESPONSE_INVALID",
    "WORDPRESS_PUBLISH_UNCONFIRMED",
  ],
  guide(
    "게시 결과를 먼저 확인해 주세요",
    "응답이 없어도 이미 게시되었을 수 있습니다. 중복 게시를 피하도록 게시 결과 확인을 먼저 사용하세요.",
    "publication",
    "게시 결과 확인",
  ),
);
register(
  ["WORDPRESS_DATE_MISMATCH"],
  guide(
    "게시된 글의 날짜를 확인해 주세요",
    "WordPress 글의 게시일이 원문과 다릅니다. 관리자에게 원문 게시일과 게시된 글을 대조·수정하도록 요청한 뒤 게시 결과 확인을 사용하세요.",
    "publication",
    "게시 결과 확인",
  ),
);
register(
  [
    "PUBLICATION_CONTENT_CHANGED",
    "PUBLICATION_TARGET_CHANGED",
    "PUBLICATION_UNEXPECTED_REMOTE_STATE",
  ],
  guide(
    "기존 게시 작업을 확인해 주세요",
    "WordPress에 있는 글·이미지와 게시 대상을 관리자와 확인하세요. 기존 작업을 확인하기 전 새 게시물을 만들지 마세요.",
    "publication",
    "게시 현황 열기",
  ),
);
register(
  [
    "PUBLICATION_IMAGE_UNAVAILABLE",
    "IMAGE_STORAGE_FAILED",
    "IMAGE_FORMAT_UNSUPPORTED",
    "IMAGE_BATCH_SIZE_EXCEEDED",
    "SOURCE_SIZE_EXCEEDED",
  ],
  guide(
    "원문 이미지·파일을 확인해 주세요",
    "원문 이미지가 열리는지 확인하세요. 파일이 없거나 지원하지 않는 형식이면 관리자에게 오류 정보를 전달하세요.",
  ),
);
register(
  ["COLLECTION_HISTORY_CURSOR_INVALID"],
  guide(
    "수집 이력을 다시 조회해 주세요",
    "검색 조건을 유지하고 첫 페이지부터 다시 불러오세요.",
    "refresh",
    "이력 다시 조회",
  ),
);

export function getErrorGuide(code: string, context: ErrorContext): ErrorGuide {
  if (
    code === "NETWORK_ERROR" ||
    code === "SERVER_UNAVAILABLE" ||
    code === "RESPONSE_INVALID"
  ) {
    if (context === "collection")
      return guide(
        "서버 연결을 확인해 주세요",
        "연결을 확인한 뒤 같은 URL로 다시 가져오세요. 이미 저장된 기사는 DB에서 재사용합니다.",
        "retry",
        "같은 URL로 조회",
      );
    if (context === "publication")
      return errorGuides.PUBLICATION_RESULT_UNKNOWN;
    if (context === "review" || context === "translation")
      return guide(
        "서버 응답을 확인하지 못했습니다",
        "현재 수정 초안은 이 화면에 남아 있습니다. 연결을 확인하고 저장 또는 번역 상태를 먼저 조회하세요.",
        "refresh",
        "최신 상태 확인",
      );
    return guide(
      "서버 연결을 확인해 주세요",
      "인터넷과 로컬 서버 연결을 확인한 뒤 다시 조회하세요.",
      "refresh",
      "다시 조회",
    );
  }
  return (
    errorGuides[code] ??
    guide(
      "작업을 완료하지 못했습니다",
      "표시된 원인을 확인하세요. 요청 도중 응답이 끊겼다면 재시도 전에 저장·게시 상태를 확인하세요. 반복되면 오류 정보를 관리자에게 전달하세요.",
      "refresh",
      "최신 상태 확인",
    )
  );
}
