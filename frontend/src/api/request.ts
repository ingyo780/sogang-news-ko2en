import { ApiError, readReviewChecks } from "../utils/apiError.ts";

let authenticationVersion = 0;
export function invalidateAuthenticationRequests() {
  authenticationVersion++;
}

export async function request<T>(
  path: string,
  options?: RequestInit,
): Promise<T> {
  const startedVersion = authenticationVersion;
  let response: Response;
  try {
    response = await fetch(path, { ...options, credentials: "same-origin" });
  } catch {
    throw new ApiError(
      "NETWORK_ERROR",
      "서버에 연결할 수 없습니다. 연결 상태를 확인해 주세요.",
    );
  }
  const body: unknown = await response.json().catch(() => null);
  // 프록시가 백엔드에 닿지 못하면 내용 없는 502·503·504를 돌려준다 (백엔드 시작·재시작 중).
  if (body === null && [502, 503, 504].includes(response.status))
    throw new ApiError(
      "SERVER_UNAVAILABLE",
      "서버에 연결할 수 없습니다. 서버가 시작 중이면 잠시 후 다시 시도해 주세요.",
      response.status,
    );
  if (!response.ok) {
    if (
      startedVersion === authenticationVersion &&
      typeof window !== "undefined" &&
      response.status === 401 &&
      body &&
      typeof body === "object" &&
      "code" in body &&
      body.code === "AUTH_REQUIRED"
    ) {
      window.dispatchEvent(new Event("sogang:auth-required"));
    }
    const message =
      body && typeof body === "object" && "message" in body
        ? body.message
        : null;
    throw new ApiError(
      body &&
        typeof body === "object" &&
        "code" in body &&
        typeof body.code === "string"
        ? body.code
        : "HTTP_ERROR",
      typeof message === "string"
        ? message
        : Array.isArray(message)
          ? message.filter((item) => typeof item === "string").join(" ")
          : "요청을 처리하지 못했습니다. 잠시 후 다시 시도해 주세요.",
      response.status,
      readReviewChecks(
        body && typeof body === "object" && "checks" in body
          ? body.checks
          : null,
      ),
      body &&
        typeof body === "object" &&
        "validationReason" in body &&
        typeof body.validationReason === "string"
        ? body.validationReason
        : undefined,
    );
  }
  if (body === null)
    throw new ApiError(
      "RESPONSE_INVALID",
      "서버 응답 형식이 올바르지 않습니다.",
    );
  return body as T;
}
