import { useEffect, useRef } from "react";
import { ConfirmationDialog } from "../ConfirmationDialog";

export function ProjectActions({ projectName, canRemove, pending, error, onRemove }: {
  projectName: string;
  canRemove: boolean;
  pending?: boolean;
  error?: string;
  onRemove: () => void;
}) {
  const menu = useRef<HTMLDetailsElement>(null);
  const trigger = useRef<HTMLElement>(null);
  const confirmation = useRef<HTMLDialogElement>(null);
  const disabled = !canRemove || pending;

  useEffect(() => {
    function closeOutside(event: PointerEvent) {
      const current = menu.current;
      if (current?.open && event.target instanceof Node && !current.contains(event.target)) {
        current.open = false;
      }
    }
    document.addEventListener("pointerdown", closeOutside);
    return () => document.removeEventListener("pointerdown", closeOutside);
  }, []);

  function reviewRemoval() {
    if (disabled || !menu.current || !confirmation.current) return;
    menu.current.open = false;
    confirmation.current.showModal();
  }

  return <>
    <details className="project-action-menu" ref={menu} onKeyDown={(event) => {
      if (event.key !== "Escape" || !event.currentTarget.open) return;
      event.preventDefault();
      event.currentTarget.open = false;
      trigger.current?.focus();
    }}>
      <summary ref={trigger} className="btn" aria-label="Project actions">More…</summary>
      <div className="project-action-popup">
        <button type="button" className="project-action-item" disabled={disabled} onClick={reviewRemoval}>
          Remove from Stackyard…
        </button>
        {!canRemove && !pending && <p className="hint">Stop services, unpublish the site and finish project operations before removing it.</p>}
      </div>
    </details>

    <ConfirmationDialog dialogRef={confirmation} className="project-removal-dialog" disabled={disabled}
      title={`Remove ${projectName} from Stackyard?`} description="Source files, secrets and database data stay on disk."
      confirmLabel="Remove project" onClose={() => trigger.current?.focus()} onConfirm={onRemove} />
    {pending && <p className="hint project-action-status" role="status">Removing project…</p>}
    {error && <p className="action-error project-action-status" role="alert">{error}</p>}
  </>;
}
