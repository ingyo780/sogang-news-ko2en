// 작업 세션: 브라우저 탭 단위(sessionStorage)
// - 새로고침해도 유지된다.
// - 탭·브라우저를 닫았다 열거나 로그아웃하면 새 세션으로 시작한다.
const sessionPrefix = "sogang.";
const startedKey = "sogang.session.started.v1";

export function isSessionStarted(): boolean {
  try {
    return sessionStorage.getItem(startedKey) === "1";
  } catch {
    return false;
  }
}

export function markSessionStarted(): void {
  try {
    sessionStorage.setItem(startedKey, "1");
  } catch {
    /* Without browser storage the page behaves as a fresh session. */
  }
}

// 로그아웃 시 이번 세션의 작업 목록·번역 선택·기간 수집 표시를 모두 지운다.
export function endSession(): void {
  try {
    for (let index = sessionStorage.length - 1; index >= 0; index--) {
      const key = sessionStorage.key(index);
      if (key?.startsWith(sessionPrefix)) sessionStorage.removeItem(key);
    }
  } catch {
    /* Nothing stored to clear. */
  }
}

export function readSessionFlag(key: string): boolean {
  try {
    return sessionStorage.getItem(key) === "1";
  } catch {
    return false;
  }
}

export function writeSessionFlag(key: string, value: boolean): void {
  try {
    if (value) sessionStorage.setItem(key, "1");
    else sessionStorage.removeItem(key);
  } catch {
    /* View preference only. */
  }
}
