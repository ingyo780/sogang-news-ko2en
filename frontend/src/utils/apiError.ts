import type { ReviewCheck } from "../../../backend/src/review/review-checks.ts";

export { readReviewChecks } from "../../../backend/src/review/review-checks.ts";

export class ApiError extends Error {
  readonly code: string;
  readonly status: number;
  readonly checks: ReviewCheck[];
  constructor(
    code: string,
    message: string,
    status = 0,
    checks: ReviewCheck[] = [],
  ) {
    super(message);
    this.name = "ApiError";
    this.code = code;
    this.status = status;
    this.checks = checks;
  }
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
    return new ApiError(error.code, error.message);
  return new ApiError(
    "UNKNOWN_ERROR",
    error instanceof Error
      ? error.message
      : typeof error === "string"
        ? error
        : "요청을 처리하지 못했습니다.",
  );
}
