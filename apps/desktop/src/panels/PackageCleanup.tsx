import { useId, useState } from "react";
import { api, type CleanupResult, type CleanupReview } from "../api";
import { useAction } from "../useAction";

export function PackageCleanup({ enabled, onRemoved }: { enabled: boolean; onRemoved: () => void }) {
  const { states, run } = useAction();
  const scopeHint = useId();
  const [review, setReview] = useState<CleanupReview | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [result, setResult] = useState<CleanupResult | null>(null);
  const [applyFailed, setApplyFailed] = useState(false);
  const [cancelled, setCancelled] = useState(false);
  const action = states.cleanup;
  const busy = !enabled || action?.pending;

  function preview() {
    setSelected([]);
    setReview(null);
    setResult(null);
    setCancelled(false);
    setApplyFailed(false);
    void run("cleanup", async () => setReview(await api.previewCleanup()));
  }
  async function apply() {
    if (!review) return;
    const chosen = review.items.filter((item) => selected.includes(item.id))
      .map(({ id, revision }) => ({ id, revision }));
    const applied = await run("cleanup", async () => {
      setResult(await api.applyCleanup(chosen));
      setSelected([]);
      setReview(null);
      onRemoved();
    });
    setApplyFailed(!applied);
  }

  return <div className="package-cleanup">
    {!review && !result && <p className="hint">Review unused managed packages before removing them.</p>}
    {!review && <button type="button" className="btn" disabled={busy} onClick={preview}>Preview cleanup</button>}
    {review && <>
      {review.items.length > 0 ? <>
        <p id={scopeHint} className="hint">Select the packages to remove. Their directories will be deleted from disk.</p>
        <fieldset className="cleanup-options" aria-describedby={scopeHint}>
          <legend>Unused managed packages</legend>
          {review.items.map((item) => (
            <label key={item.id} className="cleanup-option">
              <input type="checkbox" checked={selected.includes(item.id)} disabled={busy || applyFailed}
                onChange={(event) => {
                  const checked = event.target.checked;
                  setSelected((current) => checked ? [...current, item.id] : current.filter((id) => id !== item.id));
                }} />
              <span>
                <strong>{item.name} <span className="mono">{item.version}</span></strong>
                <span className="path mono">{item.path}</span>
                {!item.present && <span className="hint">Directory missing. Removes the inventory record.</span>}
              </span>
            </label>
          ))}
        </fieldset>
      </> : <p className="hint" role="status">No managed packages are available for cleanup.</p>}
      {review.protected.length > 0 && <details className="cleanup-protected">
        <summary>Protected packages ({review.protected.length})</summary>
        <ul>
          {review.protected.map((item) => <li key={item.id}><strong>{item.id}</strong> · {item.reason}</li>)}
        </ul>
      </details>}
      <div className="settings-actions">
        {review.items.length > 0 && <button type="button" className="btn primary"
          disabled={busy || applyFailed || selected.length === 0} onClick={() => void apply()}>
          {selected.length ? "Remove selected (" + selected.length + ")" : "Remove selected"}
        </button>}
        <button type="button" className="btn" disabled={busy} onClick={preview}>Preview again</button>
        <button type="button" className="btn ghost" disabled={action?.pending} onClick={() => {
          setReview(null);
          setSelected([]);
          setCancelled(true);
        }}>Cancel review</button>
      </div>
    </>}
    {action?.pending && <p className="hint" role="status">{review ? "Removing selected packages…" : "Checking package references…"}</p>}
    {action?.error && !cancelled && <p className="action-error" role="alert">{action.error}</p>}
    {result?.removed.length ? <p className="hint" role="status">Removed {result.removed.join(", ")}.</p> : null}
    {result?.failures.length ? <ul className="cleanup-failures" role="alert">
      {result.failures.map((item) => <li key={item.id}><strong>{item.id}</strong> · {item.reason}</li>)}
    </ul> : null}
  </div>;
}
