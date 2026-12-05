const prefix = "sogang.translation-selection.";
export function saveTranslationSelection(
  ids: string[],
  settings: {
    translationCredentialId?: string;
    translationModel?: string;
  } = {},
): string {
  const id = crypto.randomUUID();
  sessionStorage.setItem(prefix + id, JSON.stringify([...new Set(ids)]));
  sessionStorage.setItem(prefix + id + ".settings", JSON.stringify(settings));
  return id;
}
export function readTranslationSettings(params: URLSearchParams): {
  translationCredentialId?: string;
  translationModel?: string;
} {
  try {
    const value = params.has("selection")
      ? JSON.parse(
          sessionStorage.getItem(
            prefix + params.get("selection") + ".settings",
          ) ?? "{}",
        )
      : {
          translationCredentialId: params.get("credential"),
          translationModel: params.get("model"),
        };
    return typeof value.translationCredentialId === "string" &&
      /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(
        value.translationCredentialId,
      ) &&
      typeof value.translationModel === "string" &&
      /^[a-zA-Z0-9._-]{1,100}$/.test(value.translationModel)
      ? {
          translationCredentialId: value.translationCredentialId,
          translationModel: value.translationModel,
        }
      : {};
  } catch {
    return {};
  }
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
