import WorkspaceDialog from "./WorkspaceDialog";

export default function TextOnlyCollectionDialog({
  onClose,
  onConfirm,
  onRetry,
}: {
  onClose: () => void;
  onConfirm: () => void;
  onRetry?: () => void;
}) {
  return (
    <WorkspaceDialog
      title="수집이 불가능한 요소를 제외하고 텍스트만 수집할까요?"
      onClose={onClose}
    >
      <p>
        텍스트만 수집하는 기사에서는 이미지·표·동영상과 링크 주소를 제외합니다.
        제목과 남은 본문은 번역할 수 있습니다.
      </p>
      <div className="dialog-actions">
        {onRetry && (
          <button type="button" onClick={onRetry}>
            일반 수집 다시 시도
          </button>
        )}
        <button type="button" className="primary-button" onClick={onConfirm}>
          텍스트만 수집
        </button>
      </div>
    </WorkspaceDialog>
  );
}
