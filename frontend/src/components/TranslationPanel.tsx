import { Link, useNavigate } from "react-router";
import { translationSnapshot } from "../api/articles";
import { useTranslationConfiguration } from "../hooks/useTranslationConfiguration";
import type { ArticleSummary } from "../types";
import { statusLabel } from "../utils/articleStatus";
import TranslationSettings from "./TranslationSettings";
import AutomaticPublicationPanel from "./AutomaticPublicationPanel";
import { saveTranslationSelection } from "../utils/translationSelection";

interface Props {
  targets: ArticleSummary[];
  onRemove: (url: string) => void;
  onAutomaticComplete: () => void;
}

export default function TranslationPanel({
  targets,
  onRemove,
  onAutomaticComplete,
}: Props) {
  const navigate = useNavigate();
  const { config } = useTranslationConfiguration();
  const needsTranslation = targets.some((article) => !article.titleEn);
  function openWorkspace() {
    if (!targets.length) return;
    let query: URLSearchParams;
    try {
      query = new URLSearchParams({
        selection: saveTranslationSelection(
          targets.map((article) => article.id),
          translationSnapshot(config),
        ),
        start: "1",
      });
    } catch {
      query = new URLSearchParams({
        ids: targets.map((article) => article.id).join(","),
        start: "1",
        ...(config?.credentialId
          ? { credential: config.credentialId, model: config.model }
          : {}),
      });
    }
    navigate(`/translate?${query}`);
  }
  return (
    <section className="panel translation-preparation-panel" aria-label="번역 설정 및 작업 대상">
      <TranslationSettings />
      <h2 id="translation-heading">번역·검증할 기사</h2>
      <p className="hint">
        선택한 기사를 하나의 작업 화면에서 번역하고 검증합니다. 완료된 번역은
        바로 검증할 수 있습니다.
      </p>
      <h3>선택 기사 {targets.length}건</h3>
      <div className="target-list">
        {!targets.length && (
          <p className="empty-state">
            왼쪽에서 기사를 가져온 후 작업할 기사를 선택해 주세요.
          </p>
        )}
        <ul>
          {targets.map((target) => (
            <li key={target.id} className="target-row">
              <div>
                <strong>{target.titleKo}</strong>
                <p className="hint">{statusLabel[target.status]}</p>
                <Link to={`/translate?ids=${target.id}`}>
                  번역·검증 화면 열기
                </Link>
              </div>
              <button
                onClick={() => onRemove(target.sourceUrl)}
                aria-label={`${target.titleKo} 작업 대상에서 제거`}
              >
                제거
              </button>
            </li>
          ))}
        </ul>
      </div>
      <button
        className="translate-button primary-button"
        disabled={!targets.length || (needsTranslation && !config?.configured)}
        onClick={openWorkspace}
      >
        선택 기사 번역·검증 시작 ({targets.length}건)
      </button>
      <AutomaticPublicationPanel
        configuration={config}
        articleIds={targets.map((article) => article.id)}
        disabled={
          !targets.length ||
          (targets.some(
            (article) =>
              ["COLLECTED", "TRANSLATION_FAILED", "REJECTED"].includes(
                article.status,
              ) || !article.titleEn,
          ) &&
            !config?.configured)
        }
        onComplete={onAutomaticComplete}
      />
      <p className="hint">
        작업 화면 상단에서 기사를 전환하고, 하단에서 검사 완료와 게시를
        진행합니다.
      </p>
    </section>
  );
}
