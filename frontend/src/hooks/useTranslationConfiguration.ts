import { useCallback, useEffect, useState } from "react";
import { getTranslationConfiguration } from "../api/articles";
import type { TranslationConfiguration } from "../api/articles";
import { asApiError } from "../utils/apiError";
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
    const load = () => {
      void getTranslationConfiguration()
        .then((value) => {
          if (active) {
            setConfig(value);
            setError(null);
          }
        })
        .catch((cause) => {
          if (active) setError(asApiError(cause));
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
      window.removeEventListener(eventName, update);
      window.removeEventListener("focus", load);
      window.clearInterval(timer);
    };
  }, []);
  return { config, error, refresh };
}
