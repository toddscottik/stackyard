import { useCallback, useState } from "react";
import { api, type Status } from "../api";
import { shortcutModifier } from "../Shell";
import { useAction } from "../useAction";
import { useResource } from "../useResource";

export function SettingsAbout({ native, status }: { native: boolean; status: Status | undefined }) {
  const connected = status !== undefined;
  const loadBuild = useCallback(() => api.settingsBuildInfo(connected), [connected]);
  const build = useResource(loadBuild, { enabled: native, identity: status?.pid });
  const info = build.value;
  const fields: readonly [string, string | number | null | undefined][] = [
    ["Desktop version", info?.desktopVersion],
    ["Engine version", info?.engineVersion],
    ["Engine API", status?.apiVersion],
    ["Registry schema", status?.schemaVersion],
    ["Catalog revision", info?.catalogRevision],
    ["Platform", info?.target],
  ];
  const issue = build.error || info?.engineError;
  return <div className="settings-about">
    <section className="settings-card" aria-labelledby="versions-heading">
      <h2 id="versions-heading">Build information</h2>
      <dl className="settings-build">
        {fields.map(([label, value]) => <div key={label}>
          <dt>{label}</dt>
          <dd className="mono">{value ?? "—"}</dd>
        </div>)}
      </dl>
      {build.loading && <p className="hint" role="status">Loading build information…</p>}
      {!connected && <p className="hint">Engine information appears when connected.</p>}
      {issue && <div className="notice" role="alert">
        <span>{issue}</span>
        <button type="button" className="btn" disabled={build.loading} onClick={build.refresh}>Retry</button>
      </div>}
    </section>
    <Diagnostics enabled={connected} native={native} />
    <details className="settings-card">
      <summary>Keyboard shortcuts</summary>
      <p>Use <kbd>{shortcutModifier}+Shift+1</kbd> through <kbd>{shortcutModifier}+Shift+5</kbd> to switch sections in menu order.
        Use <kbd>{shortcutModifier}+,</kbd> to open Settings.</p>
      <p>Use the Left and Right Arrow keys to switch tabs. Home and End move to the first and last tab.</p>
    </details>
  </div>;
}

function Diagnostics({ enabled, native }: { enabled: boolean; native: boolean }) {
  const { states, run } = useAction();
  const [report, setReport] = useState("");
  const [saved, setSaved] = useState("");
  const action = states.report;
  return <section className="settings-card" aria-labelledby="settings-diagnostics-heading">
    <h2 id="settings-diagnostics-heading">Diagnostics</h2>
    <p className="hint">Review projects, installed packages, and database status before saving a redacted text report.</p>
    {!enabled && !report && <p className="hint">Reconnect to the engine to create a report.</p>}
    <div className="settings-actions">
      <button type="button" className="btn" disabled={!enabled || action?.pending} onClick={() => {
        setSaved("");
        void run("report", async () => setReport(await api.diagnostics()));
      }}>{report ? "Refresh report" : "Create diagnostics report"}</button>
      {report && <button type="button" className="btn primary" disabled={!native || action?.pending} onClick={() => {
        setSaved("");
        void run("report", async () => {
          const path = await api.saveDiagnostics(report);
          if (path) setSaved(path);
        });
      }}>Save report…</button>}
    </div>
    {action?.pending && <p className="hint" role="status">Working…</p>}
    {action?.error && <p className="action-error" role="alert">{action.error}</p>}
    {report && <pre className="report mono" aria-label="Diagnostics report" tabIndex={0}>{report}</pre>}
    {saved && <p className="hint" role="status">Saved to <span className="mono">{saved}</span></p>}
  </section>;
}
