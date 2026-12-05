import { useState } from "react";
import {
  applyTranslationSettings,
  connectTranslation,
  disconnectTranslation,
} from "../api/articles";
import type {
  TranslationConfiguration,
  TranslationProvider,
} from "../api/articles";
import {
  notifyTranslationConfiguration,
  useTranslationConfiguration,
} from "../hooks/useTranslationConfiguration";
import { asApiError } from "../utils/apiError";
import type { ApiError } from "../utils/apiError";
import ErrorNotice from "./ErrorNotice";

const providers = ["openai", "gemini", "claude"] as const;
const labels = { openai: "GPT", gemini: "Gemini", claude: "Claude" };
const keyLabels = {
  openai: "OpenAI API 키",
  gemini: "Gemini API 키",
  claude: "Anthropic API 키",
};
const keyLinks = {
  openai: "https://platform.openai.com/api-keys",
  gemini: "https://aistudio.google.com/api-keys",
  claude: "https://platform.claude.com/settings/keys",
};

// 서비스를 고르면 지금 적용된 모델을, 없으면 목록의 첫 모델을 사용한다.
function preferredModel(
  config: TranslationConfiguration | null,
  provider: TranslationProvider,
) {
  const models =
    config?.providers.find((entry) => entry.id === provider)?.models ?? [];
  return config?.provider === provider &&
    models.some((entry) => entry.id === config.model)
    ? config.model
    : (models[0]?.id ?? "");
}

// 설정 적용 버튼 없이, 연결된 서비스의 모델을 곧바로 적용한다.
function applyPreferred(
  config: TranslationConfiguration,
  provider: TranslationProvider,
) {
  const entry = config.providers.find((item) => item.id === provider);
  const model = preferredModel(config, provider);
  if (
    !entry?.credentialId ||
    !model ||
    (config.configured &&
      config.provider === provider &&
      config.model === model &&
      config.credentialId === entry.credentialId)
  )
    return Promise.resolve(config);
  return applyTranslationSettings(entry.credentialId, model);
}

export default function TranslationSettings() {
  const { config, error: loadError } = useTranslationConfiguration();
  const [selected, setSelected] = useState<TranslationProvider | null>(null);
  const provider = selected ?? config?.provider ?? "openai";
  const connection = config?.providers.find((entry) => entry.id === provider);
  const [apiKey, setApiKey] = useState("");
  const [visible, setVisible] = useState(false);
  const [chosen, setChosen] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const models = connection?.models ?? [];
  const model = models.some((entry) => entry.id === chosen)
    ? chosen
    : preferredModel(config, provider);

  async function run(action: () => Promise<TranslationConfiguration>) {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      notifyTranslationConfiguration(await action());
    } catch (cause) {
      setChosen("");
      setError(asApiError(cause));
    } finally {
      setBusy(false);
    }
  }
  function changeProvider(value: TranslationProvider) {
    setSelected(value);
    setApiKey("");
    setVisible(false);
    setChosen("");
    setError(null);
    if (
      config?.providers.find((entry) => entry.id === value)?.credentialId
    )
      void run(() => applyPreferred(config, value));
  }
  return (
    <section className="api-settings-panel" aria-label="번역 API 설정">
      <div>
        <div className="settings-field-label">
          <label htmlFor="translation-provider">모델 선정</label>
          <span
            className={`connection-status${config?.configured ? " connected" : ""}`}
            role="status"
            title={
              config?.configured && config.expiresAt
                ? `연결 만료: ${new Date(config.expiresAt).toLocaleString(
                    "ko-KR",
                    { timeZone: "Asia/Seoul" },
                  )} (한국 시간)`
                : undefined
            }
          >
            {config?.configured
              ? `${labels[config.provider!]} 연결됨`
              : "연결 필요"}
          </span>
        </div>
        <select
          id="translation-provider"
          value={provider}
          disabled={busy}
          onChange={(event) =>
            changeProvider(event.target.value as TranslationProvider)
          }
        >
          {providers.map((value) => (
            <option key={value} value={value}>
              {labels[value]}
              {config?.providers.find((entry) => entry.id === value)?.connected
                ? " (연결됨)"
                : ""}
            </option>
          ))}
        </select>
      </div>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          const key = apiKey.trim();
          if (!key) return;
          void run(async () => {
            const connected = await connectTranslation(provider, key);
            notifyTranslationConfiguration(connected);
            setApiKey("");
            setVisible(false);
            return applyPreferred(connected, provider);
          });
        }}
      >
        <div className="settings-field-label">
          <label htmlFor="translation-api-key">{keyLabels[provider]}</label>
          <span className="settings-field-aux">
            <a href={keyLinks[provider]} target="_blank" rel="noreferrer">
              API 키 발급
            </a>
            {connection?.connected && (
              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  void run(() => disconnectTranslation(provider))
                }
              >
                연결 해제
              </button>
            )}
          </span>
        </div>
        <div className="api-key-input">
          <input
            id="translation-api-key"
            type={visible ? "text" : "password"}
            autoComplete="off"
            spellCheck={false}
            value={apiKey}
            disabled={busy}
            onChange={(event) => setApiKey(event.target.value)}
            placeholder={
              connection?.connected
                ? "다른 키로 연결하려면 입력"
                : "API 키를 입력해 주세요"
            }
          />
          <button
            type="button"
            disabled={busy}
            aria-pressed={visible}
            onClick={() => setVisible((value) => !value)}
          >
            {visible ? "숨기기" : "표시"}
          </button>
          <button type="submit" disabled={busy || !apiKey.trim()}>
            {busy ? "확인 중…" : "확인"}
          </button>
        </div>
      </form>
      {!!models.length && (
        <div>
          <div className="settings-field-label">
            <label htmlFor="translation-model">세부 모델</label>
          </div>
          <select
            id="translation-model"
            value={model}
            disabled={busy}
            onChange={(event) => {
              const value = event.target.value;
              setChosen(value);
              if (connection?.credentialId)
                void run(() =>
                  applyTranslationSettings(connection.credentialId!, value),
                );
            }}
          >
            {models.map((entry) => (
              <option key={entry.id} value={entry.id}>
                {entry.label}
              </option>
            ))}
          </select>
        </div>
      )}
      {(error || loadError) && (
        <ErrorNotice error={(error || loadError)!} context="translation" />
      )}
    </section>
  );
}
