import { useId, type RefObject } from "react";

export function ConfirmationDialog({ dialogRef, className, title, description, confirmLabel, disabled, onClose, onConfirm }: {
  dialogRef: RefObject<HTMLDialogElement | null>;
  className: string;
  title: string;
  description: string;
  confirmLabel: string;
  disabled?: boolean;
  onClose?: () => void;
  onConfirm: () => void;
}) {
  const titleId = useId();
  const descriptionId = useId();
  return <dialog ref={dialogRef} className={`confirmation-dialog ${className}`} aria-labelledby={titleId}
    aria-describedby={descriptionId} onClose={onClose}>
    <h3 id={titleId}>{title}</h3>
    <p id={descriptionId}>{description}</p>
    <div className="row">
      <button type="button" className="btn" onClick={() => dialogRef.current?.close()}>Cancel</button>
      <button type="button" className="btn danger" disabled={disabled} onClick={() => {
        dialogRef.current?.close();
        onConfirm();
      }}>{confirmLabel}</button>
    </div>
  </dialog>;
}
