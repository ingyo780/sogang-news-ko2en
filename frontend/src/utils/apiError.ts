export class ApiError extends Error {
  readonly code: string;
  readonly status: number;
  constructor(code: string, message: string, status = 0) {
    super(message);
    this.name = "ApiError";
    this.code = code;
    this.status = status;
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
