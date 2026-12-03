import { useEffect, useRef } from "react";
import type { ReactNode } from "react";

export default function WorkspaceDialog({
  title,
  children,
  onClose,
  wide = false,
}: {
  title: string;
  children: ReactNode;
  onClose: () => void;
  wide?: boolean;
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
      className={`workspace-dialog${wide ? " preview-dialog" : ""}`}
      aria-label={title}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
    >
      <header className="dialog-heading">
        <h2>{title}</h2>
        <button type="button" onClick={onClose} aria-label="닫기">
          닫기
        </button>
      </header>
      {children}
    </dialog>
  );
}
