type Props = {
  visible: boolean;
  label: string;
  controls: string;
  disabled?: boolean;
  onToggle: () => void;
};

export default function VisibilityToggle({
  visible,
  label,
  controls,
  disabled,
  onToggle,
}: Props) {
  const action = `${label} ${visible ? "숨기기" : "보기"}`;
  return (
    <button
      className="visibility-toggle"
      type="button"
      disabled={disabled}
      aria-label={action}
      aria-pressed={visible}
      aria-controls={controls}
      title={action}
      onClick={onToggle}
    >
      <svg
        width="20"
        height="20"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        {visible ? (
          <>
            <path d="m3 3 18 18M10.6 10.6a2 2 0 0 0 2.8 2.8M9.8 5.2A10.8 10.8 0 0 1 12 5c6 0 10 7 10 7a17.5 17.5 0 0 1-3.2 3.9M6.5 6.5A18.1 18.1 0 0 0 2 12s4 7 10 7a10.8 10.8 0 0 0 5.5-1.5" />
          </>
        ) : (
          <>
            <path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12Z" />
            <circle cx="12" cy="12" r="3" />
          </>
        )}
      </svg>
    </button>
  );
}
