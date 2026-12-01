import { useState } from "react";
import { api, type SettingsPath } from "../api";
import { useAction } from "../useAction";
import { useResource } from "../useResource";
import { PackageCleanup } from "./PackageCleanup";

export function SettingsData({ enabled, engineId, onPackagesChanged }: {
  enabled: boolean;
  engineId: number | null;
  onPackagesChanged: () => void;
}) {
  const paths = useResource(api.settingsPaths, { enabled, identity: engineId });
  return <div className="settings-layout">
    <section className="settings-card" aria-labelledby="data-paths-heading">
      <h2 id="data-paths-heading">Storage locations</h2>
      {paths.loading && paths.value === undefined && <p className="hint" role="status">Loading paths…</p>}
      {paths.error && <div className="notice" role="alert">
        <span>{paths.error}</span>
        <button type="button" className="btn" disabled={paths.loading || !enabled} onClick={paths.refresh}>Retry</button>
      </div>}
      {paths.value && !paths.error ? <div className="settings-paths">
        <StoragePath location="data" title="Stackyard data" path={paths.value.dataDir} enabled={enabled} />
        <StoragePath location="logs" title="Runtime logs" path={paths.value.logsDir} enabled={enabled} />
      </div> : null}
      {!enabled && <p className="hint">Connect to the engine to view its storage locations.</p>}
    </section>
    <section className="settings-card" aria-labelledby="data-cleanup-heading">
      <h2 id="data-cleanup-heading">Package cleanup</h2>
      <PackageCleanup enabled={enabled} onRemoved={onPackagesChanged} />
    </section>
  </div>;
}

function StoragePath({ location, title, path, enabled }: {
  location: SettingsPath;
  title: string;
  path: string;
  enabled: boolean;
}) {
  const { states, run } = useAction();
  const [copied, setCopied] = useState(false);
  const action = states.path;
  const busy = !enabled || action?.pending;
  function operate(copy: boolean) {
    setCopied(false);
    void run("path", async () => {
      await api.settingsPathAction(location, copy);
      setCopied(copy);
    });
  }
  return <div className="settings-path">
    <div>
      <h3>{title}</h3>
      <p className="mono path">{path}</p>
    </div>
    <div className="settings-actions">
      <button type="button" className="btn" aria-label={"Open " + title} disabled={busy} onClick={() => operate(false)}>Open folder</button>
      <button type="button" className="btn" aria-label={"Copy " + title + " path"} disabled={busy} onClick={() => operate(true)}>Copy path</button>
    </div>
    {copied && <p className="hint" role="status">Path copied.</p>}
    {action?.error && <p className="action-error" role="alert">{action.error}</p>}
  </div>;
}
