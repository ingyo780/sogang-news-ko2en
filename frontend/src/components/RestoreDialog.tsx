import { useEffect, useRef } from "react";

// 재시작 후 처음 열었을 때, 지난 작업 목록에 작업이 안 된 기사가 있으면 묻는다.
export default function RestoreDialog({
  count,
  onAccept,
  onDecline,
}: {
  count: number;
  onAccept: () => void;
  onDecline: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return (
    <dialog
      ref={ref}
      className="workspace-dialog restore-dialog"
      aria-labelledby="restore-dialog-title"
      aria-describedby="restore-dialog-description"
      // 예·아니오 중 하나를 골라야 하므로 Esc로 닫지 않는다.
      onCancel={(event) => event.preventDefault()}
    >
      <h2 id="restore-dialog-title">
        작업이 안 된 기사가 {count}건 있습니다. 불러올까요?
      </h2>
      <p id="restore-dialog-description" className="hint">
        번역을 시작했지만 승인을 마치지 않은 기사입니다. 아니오를 누르면 작업
        목록을 비우고 새로 시작합니다. 기사는 수집 이력에 그대로 남습니다.
      </p>
      <div className="dialog-actions">
        <button type="button" onClick={onDecline}>
          아니오
        </button>
        <button
          type="button"
          className="primary-button"
          onClick={onAccept}
          autoFocus
        >
          예
        </button>
      </div>
    </dialog>
  );
}
