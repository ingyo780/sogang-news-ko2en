interface Props {
  targets: { sourceUrl: string; title: string }[];
  onRemove: (url: string) => void;
}

export default function TranslationPanel({ targets, onRemove }: Props) {
  return (
    <section className="panel" aria-labelledby="translation-heading">
      <h2 id="translation-heading">번역 준비</h2>
      <p className="hint">
        번역 기능 연결 예정 · API 키를 입력받거나 저장하지 않습니다.
      </p>
      <fieldset disabled className="translation-settings">
        <legend>번역 설정</legend>
        <label htmlFor="api-key">API 키</label>
        <input
          id="api-key"
          type="password"
          placeholder="번역 기능 연결 예정"
          autoComplete="off"
        />
        <label htmlFor="model">모델</label>
        <select id="model">
          <option>모델 선택 (연결 예정)</option>
        </select>
      </fieldset>
      <h3>
        번역할 기사 <span className="hint">{targets.length}건</span>
      </h3>
      <div className="target-list">
        {!targets.length && (
          <p className="empty-state">
            왼쪽에서 기사를 가져온 후 번역할 기사를 선택해 주세요.
          </p>
        )}
        <ul>
          {targets.map((target) => (
            <li key={target.sourceUrl} className="target-row">
              <div>
                <strong>{target.title}</strong>
                <a href={target.sourceUrl} target="_blank" rel="noreferrer">
                  {target.sourceUrl}
                </a>
              </div>
              <button
                type="button"
                onClick={() => onRemove(target.sourceUrl)}
                aria-label={`${target.title} 번역 대상에서 제거`}
              >
                제거
              </button>
            </li>
          ))}
        </ul>
      </div>
      <button type="button" className="translate-button" disabled>
        번역하기 (연결 예정)
      </button>
    </section>
  );
}
