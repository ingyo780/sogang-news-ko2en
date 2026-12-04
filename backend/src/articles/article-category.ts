export const articleCategories = ['NEWS', 'PEOPLE', 'RESEARCH'] as const;
export type KnownCategory = (typeof articleCategories)[number];
export const categoryBoards: Record<KnownCategory, string> = {
  NEWS: '143',
  PEOPLE: '610',
  RESEARCH: '58',
};
export const categorySlugs: Record<KnownCategory, string> = {
  NEWS: 'sogang-news',
  PEOPLE: 'sogang-people',
  RESEARCH: 'research-highlights',
};
export function categoryForBoard(
  board: string | null | undefined,
): KnownCategory | 'UNKNOWN' {
  return (
    articleCategories.find((category) => categoryBoards[category] === board) ??
    'UNKNOWN'
  );
}
export function knownCategory(value: unknown): value is KnownCategory {
  return articleCategories.some((category) => category === value);
}
