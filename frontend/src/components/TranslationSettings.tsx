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
  const [notice, setNotice] = useState("");
  const models = connection?.models ?? [];
  const model = models.some((entry) => entry.id === chosen)
    ? chosen
    : config?.provider === provider &&
        models.some((entry) => entry.id === config.model)
      ? config.model
      : (models[0]?.id ?? "");
  const applied =
    config?.configured &&
    config.provider === provider &&
    config.model === model &&
    config.credentialId === connection?.credentialId;

  function switchProvider(value: TranslationProvider) {
    setSelected(value);
    setApiKey("");
    setVisible(false);
    setChosen("");
    setError(null);
    setNotice("");
  }
  async function run(
    action: () => Promise<TranslationConfiguration>,
    success: string,
  ) {
    if (busy) return;
    setBusy(true);
    setError(null);
    setNotice("");
    try {
      const next = await action();
      notifyTranslationConfiguration(next);
      setApiKey("");
      setVisible(false);
      setNotice(success);
    } catch (cause) {
      setError(asApiError(cause));
    } finally {
      setBusy(false);
    }
  }
  return (
    <section
      className="api-settings-panel"
      aria-labelledby="api-settings-heading"
    >
      <div className="panel-heading">
        <div>
          <h2 id="api-settings-heading">번역 API 설정</h2>
          <p className="hint">
            사용할 서비스를 선택하고 해당 서비스의 API 키를 연결해 주세요.
          </p>
        </div>
        <span
          className={`connection-badge ${config?.configured ? "connected" : ""}`}
          role="status"
        >
          {config?.configured
            ? `${labels[config.provider!]} 연결됨`
            : "연결 필요"}
        </span>
      </div>
      <div className="provider-options" role="group" aria-label="AI 서비스">
        {(["openai", "gemini", "claude"] as const).map((value) => (
          <button
            type="button"
            key={value}
            aria-pressed={provider === value}
            disabled={busy}
            onClick={() => switchProvider(value)}
          >
            {labels[value]}
            {config?.providers.find((entry) => entry.id === value)
              ?.connected ? (
              <span className="provider-connected">연결됨</span>
            ) : null}
          </button>
        ))}
      </div>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void run(
            () => connectTranslation(provider, apiKey.trim()),
            "키 확인을 완료했습니다. 모델을 선택하고 설정을 적용해 주세요.",
          );
        }}
      >
        <div className="api-settings-grid">
          <div>
            <label htmlFor="translation-api-key">{keyLabels[provider]}</label>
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
            </div>
          </div>
          <button
            type="submit"
            className="primary-button"
            disabled={busy || !apiKey.trim()}
          >
            {busy ? "처리 중…" : "키 확인·모델 불러오기"}
          </button>
        </div>
      </form>
      <div className="api-settings-grid model-settings">
        <div>
          <label htmlFor="translation-model">번역 모델</label>
          <select
            id="translation-model"
            value={model}
            disabled={busy || !models.length}
            onChange={(event) => setChosen(event.target.value)}
          >
            {!models.length && (
              <option value="">키를 연결하면 지원 모델이 표시됩니다</option>
            )}
            {models.map((entry) => (
              <option key={entry.id} value={entry.id}>
                {entry.label}
              </option>
            ))}
          </select>
        </div>
        <button
          type="button"
          className="primary-button"
          disabled={busy || !connection?.credentialId || !model || !!applied}
          onClick={() => {
            if (connection?.credentialId)
              void run(
                () => applyTranslationSettings(connection.credentialId!, model),
                "번역 설정을 적용했습니다. 새로 시작하는 작업부터 사용합니다.",
              );
          }}
        >
          {applied ? "적용됨" : "설정 적용"}
        </button>
      </div>
      <div className="api-settings-footer">
        <p className="hint">
          {config?.configured
            ? `새 번역: ${labels[config.provider!]} · ${config.model}`
            : "기사 수집과 저장된 번역 검토는 API 연결 없이 이용할 수 있습니다."}
        </p>
        <a href={keyLinks[provider]} target="_blank" rel="noreferrer">
          API 키 발급
        </a>
        {connection?.connected && (
          <button
            type="button"
            disabled={busy}
            onClick={() =>
              void run(
                () => disconnectTranslation(provider),
                "선택한 서비스의 API 연결을 해제했습니다.",
              )
            }
          >
            이 서비스 연결 해제
          </button>
        )}
      </div>
      <p className="hint">
        API 키는 서버에 암호화해 보관하며 연결은 24시간 후 만료됩니다. 실제 번역
        비용은 선택한 서비스 계정에 청구됩니다. 키 확인은 모델 목록만
        조회합니다.
      </p>
      {connection?.expiresAt && (
        <p className="hint">
          연결 만료:{" "}
          {new Date(connection.expiresAt).toLocaleString("ko-KR", {
            timeZone: "Asia/Seoul",
          })}{" "}
          (한국 시간)
        </p>
      )}
      {notice && (
        <p role="status" className="success-message">
          {notice}
        </p>
      )}
      {(error || loadError) && (
        <ErrorNotice error={(error || loadError)!} context="translation" />
      )}
    </section>
  );
}
