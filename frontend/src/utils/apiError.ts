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
