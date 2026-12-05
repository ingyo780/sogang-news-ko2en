const prefix = "sogang.translation-selection.";
export function saveTranslationSelection(ids: string[]): string {
  const id = crypto.randomUUID();
  sessionStorage.setItem(prefix + id, JSON.stringify([...new Set(ids)]));
  return id;
}
export function readTranslationSelection(params: URLSearchParams): string[] {
  try {
    const selected: unknown = params.has("selection")
      ? JSON.parse(
          sessionStorage.getItem(prefix + params.get("selection")) ?? "[]",
        )
      : (params.get("ids") ?? "").split(",");
    return Array.isArray(selected)
      ? [
          ...new Set(
            selected.filter(
              (value): value is string =>
                typeof value === "string" &&
                /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(value),
            ),
          ),
        ]
      : [];
  } catch {
    return [];
  }
}

export async function mapConcurrent<T, R>(
  values: T[],
  callback: (value: T) => Promise<R>,
  concurrency = 6,
): Promise<PromiseSettledResult<R>[]> {
  const results: PromiseSettledResult<R>[] = new Array(values.length);
  let index = 0;
  await Promise.all(
    Array.from({ length: Math.min(concurrency, values.length) }, async () => {
      while (index < values.length) {
        const current = index++;
        try {
          results[current] = {
            status: "fulfilled",
            value: await callback(values[current]),
          };
        } catch (reason) {
          results[current] = { status: "rejected", reason };
        }
      }
    }),
  );
  return results;
}
