import { isServerUnavailable } from "../utils/apiError.ts";
import type { ApiError } from "../utils/apiError.ts";

// 백엔드 시작(nest --watch 컴파일)에 1분 가까이 걸리므로 그동안은 오류 대신 대기 안내를 보인다.
export const serverWaitLimit = 60_000;

export const authRetryDelay = (attempt: number) =>
  Math.min(1000 * (attempt + 1), 5000);

// 로그인 상태 확인이 실패했을 때 화면을 어떻게 바꿀지 정한다.
// - signed-out: 세션 만료·미로그인. 로그인 화면으로 보낸다.
// - keep: 이미 로그인된 화면은 일시적 실패로 닫지 않는다. 실제 만료는 401로 처리된다.
// - wait: 아직 로그인 여부를 모르고 서버가 시작 중이다. 대기 안내 후 자동 재확인.
// - error: 오류를 보이되 계속 자동 재확인한다.
export function classifyAuthFailure(
  problem: ApiError,
  signedIn: boolean,
  waitedMs: number,
): "signed-out" | "keep" | "wait" | "error" {
  if (problem.status === 401) return "signed-out";
  if (signedIn) return "keep";
  return isServerUnavailable(problem) && waitedMs < serverWaitLimit
    ? "wait"
    : "error";
}
