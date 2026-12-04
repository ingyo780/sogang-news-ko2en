export type CollectionWorkspace = {
  ids: string[];
  selectedIds: string[];
  origins: Record<string, "extracted" | "database">;
};
export const workspaceKey = "sogang.collection-workspace.v1";
const isId = (value: unknown): value is string =>
  typeof value === "string" &&
  /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(value);
export function parseWorkspace(raw: string | null): CollectionWorkspace {
  try {
    const value = JSON.parse(raw ?? "null");
    const ids: string[] = Array.isArray(value?.ids)
      ? [...new Set<string>(value.ids.filter(isId))].slice(0, 100)
      : [];
    return {
      ids,
      selectedIds: Array.isArray(value?.selectedIds)
        ? value.selectedIds.filter(
            (id: unknown) => isId(id) && ids.includes(id),
          )
        : [],
      origins: Object.fromEntries(
        ids.map((id) => [
          id,
          value?.origins?.[id] === "extracted" ? "extracted" : "database",
        ]),
      ),
    };
  } catch {
    return { ids: [], selectedIds: [], origins: {} };
  }
}
export function loadWorkspace(): CollectionWorkspace {
  try {
    return parseWorkspace(localStorage.getItem(workspaceKey));
  } catch {
    return parseWorkspace(null);
  }
}
export function persistWorkspace(value: CollectionWorkspace): boolean {
  try {
    localStorage.setItem(workspaceKey, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}
