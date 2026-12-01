import { useEffect, useId, useRef, useState } from "react";

type Props = {
  label: string;
  confirmLabel: string;
  consequence: string;
  disabled?: boolean;
  className?: string;
  onConfirm: () => void;
};

export function ConfirmAction({ label, confirmLabel, consequence, disabled, className = "btn", onConfirm }: Props) {
  const [review, setReview] = useState(false);
  const description = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const restoreFocus = useRef(false);
  useEffect(() => {
    if (review) cancel.current?.focus();
    else if (restoreFocus.current) {
      trigger.current?.focus();
      restoreFocus.current = false;
    }
  }, [review]);

  function cancelReview() {
    restoreFocus.current = true;
    setReview(false);
  }

  if (!review) {
    return <button ref={trigger} type="button" className={className} disabled={disabled} onClick={() => setReview(true)}>{label}</button>;
  }
  return <div className="action-review" role="group" aria-label={label} aria-describedby={description}
    onKeyDown={(event) => {
      if (event.key === "Escape") cancelReview();
    }}>
    <p className="hint" id={description}>{consequence}</p>
    <div className="action-review-buttons">
      <button type="button" className={className} disabled={disabled} aria-describedby={description} onClick={() => {
        setReview(false);
        onConfirm();
      }}>{confirmLabel}</button>
      <button ref={cancel} type="button" className="btn ghost" onClick={cancelReview}>Cancel</button>
    </div>
  </div>;
}
