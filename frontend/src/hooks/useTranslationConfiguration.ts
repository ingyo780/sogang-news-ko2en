import { useCallback, useEffect, useState } from "react";
import { getTranslationConfiguration } from "../api/articles";
import type { TranslationConfiguration } from "../api/articles";
import { asApiError, isServerUnavailable } from "../utils/apiError";
import type { ApiError } from "../utils/apiError";

const eventName = "sogang:translation-settings";
export function notifyTranslationConfiguration(
  config: TranslationConfiguration,
) {
  window.dispatchEvent(new CustomEvent(eventName, { detail: config }));
}
export function useTranslationConfiguration() {
  const [config, setConfig] = useState<TranslationConfiguration | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const refresh = useCallback(async () => {
    try {
      const value = await getTranslationConfiguration();
      setConfig(value);
      setError(null);
      return value;
    } catch (cause) {
      setError(asApiError(cause));
      return null;
    }
  }, []);
  useEffect(() => {
    let active = true;
    let retryTimer: number | undefined;
    const load = () => {
      window.clearTimeout(retryTimer);
      void getTranslationConfiguration()
        .then((value) => {
          if (active) {
            setConfig(value);
            setError(null);
          }
        })
        .catch((cause) => {
          if (!active) return;
          const problem = asApiError(cause);
          setError(problem);
          // 서버 재시작 중이면 60초 주기를 기다리지 않고 곧 다시 불러온다.
          if (isServerUnavailable(problem))
            retryTimer = window.setTimeout(load, 5000);
        });
    };
    const update = (event: Event) => {
      setConfig((event as CustomEvent<TranslationConfiguration>).detail);
      setError(null);
    };
    load();
    window.addEventListener(eventName, update);
    window.addEventListener("focus", load);
    const timer = window.setInterval(load, 60000);
    return () => {
      active = false;
      window.clearTimeout(retryTimer);
      window.removeEventListener(eventName, update);
      window.removeEventListener("focus", load);
      window.clearInterval(timer);
    };
  }, []);
  return { config, error, refresh };
}
