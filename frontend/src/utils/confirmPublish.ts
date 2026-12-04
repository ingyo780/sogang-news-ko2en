// 게시하면 WordPress에 바로 공개되므로 누르기 전에 한 번 더 확인한다
export function confirmPublish(
  titles: string[],
  categories?: string[],
): boolean {
  const shown = titles.slice(0, 10).map((title) => `· ${title}`);
  if (titles.length > 10) shown.push(`· 외 ${titles.length - 10}건`);
  return window.confirm(
    [
      `${titles.length}건을 WordPress에 게시합니다. 게시하면 바로 공개됩니다.`,
      ...(categories?.length
        ? [
            `분류별: ${[...new Set(categories)].map((category) => `${category} ${categories.filter((value) => value === category).length}건`).join(" · ")}`,
          ]
        : []),
      "",
      ...shown,
      "",
      "계속할까요?",
    ].join("\n"),
  );
}
