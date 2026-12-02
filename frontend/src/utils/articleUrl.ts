export function normalizeArticleUrl(input: string): string {
  try {
    const url = new URL(input.trim());
    if (
      url.protocol !== "https:" ||
      url.hostname !== "www.sogang.ac.kr" ||
      url.port ||
      url.username ||
      url.password ||
      !/^\/ko\/detail\/[1-9]\d*\/?$/.test(url.pathname)
    )
      throw new Error();
    return `https://www.sogang.ac.kr/ko/detail/${url.pathname.split("/").filter(Boolean).at(-1)}`;
  } catch {
    throw new Error(
      "https://www.sogang.ac.kr/ko/detail/기사번호 형식의 주소를 입력해 주세요.",
    );
  }
}
