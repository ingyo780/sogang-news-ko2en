import type { ReviewCheck } from "../../../backend/src/review/review-checks.ts";

export { readReviewChecks } from "../../../backend/src/review/review-checks.ts";

export class ApiError extends Error {
  readonly code: string;
  readonly status: number;
  readonly checks: ReviewCheck[];
  readonly validationReason?: string;
  constructor(
    code: string,
    message: string,
    status = 0,
    checks: ReviewCheck[] = [],
    validationReason?: string,
  ) {
    super(message);
    this.name = "ApiError";
    this.code = code;
    this.status = status;
    this.checks = checks;
    this.validationReason =
      typeof validationReason === "string" &&
      /^[A-Z_]{1,64}$/.test(validationReason)
        ? validationReason
        : undefined;
  }
}

// 서버에 닿지 못한 실패. 백엔드가 시작·재시작 중이면 잠시 후 다시 확인하면 된다.
export function isServerUnavailable(error: unknown) {
  const { code } = asApiError(error);
  return code === "SERVER_UNAVAILABLE" || code === "NETWORK_ERROR";
}

export function asApiError(error: unknown): ApiError {
  if (error instanceof ApiError) return error;
  if (
    error &&
    typeof error === "object" &&
    "code" in error &&
    typeof error.code === "string" &&
    "message" in error &&
    typeof error.message === "string"
  )
    return new ApiError(
      error.code,
      error.message,
      0,
      [],
      "validationReason" in error && typeof error.validationReason === "string"
        ? error.validationReason
        : undefined,
    );
  return new ApiError(
    "UNKNOWN_ERROR",
    error instanceof Error
      ? error.message
      : typeof error === "string"
        ? error
        : "요청을 처리하지 못했습니다.",
  );
}
