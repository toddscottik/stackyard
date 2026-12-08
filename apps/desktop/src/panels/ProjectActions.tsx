import { useEffect, useId, useRef } from "react";

export function ProjectActions({ projectName, canRemove, pending, error, onRemove }: {
  projectName: string;
  canRemove: boolean;
  pending?: boolean;
  error?: string;
  onRemove: () => void;
}) {
  const title = useId();
  const description = useId();
  const menu = useRef<HTMLDetailsElement>(null);
  const trigger = useRef<HTMLElement>(null);
  const confirmation = useRef<HTMLDialogElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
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
    cancel.current?.focus();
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

    <dialog ref={confirmation} className="project-removal-dialog" aria-labelledby={title} aria-describedby={description}
      onClose={() => trigger.current?.focus()}>
      <h3 id={title}>Remove {projectName} from Stackyard?</h3>
      <p id={description}>Source files, secrets and database data stay on disk.</p>
      <div className="row">
        <button ref={cancel} type="button" className="btn" onClick={() => confirmation.current?.close()}>Cancel</button>
        <button type="button" className="btn danger" disabled={disabled} onClick={() => {
          confirmation.current?.close();
          onRemove();
        }}>Remove project</button>
      </div>
    </dialog>
    {pending && <p className="hint project-action-status" role="status">Removing project…</p>}
    {error && <p className="action-error project-action-status" role="alert">{error}</p>}
  </>;
}
