import { useCallback, useEffect, useId, useState } from "react";
import {
  api, errorText,
  type CatalogItem, type PhpExtensionArtifact, type PhpExtensionDownload, type PhpIdentity, type Project, type Scope,
} from "../api";
import { useResource } from "../useResource";
import { ConfirmAction } from "../ConfirmAction";
import type { ActivityController } from "./Activity";
import "./php-stack.css";

type Props = {
  project: Project;
  enabled: boolean;
  activity: ActivityController;
  onActivity: (id: string) => void;
  refreshProjects: () => void;
  onDependencies: (scopeId: string) => void;
  scopeId?: string;
  onScope: (scopeId: string) => void;
};

function abiDetails(abi: PhpIdentity) {
  return [
    `PHP ${abi.version}`, abi.target, abi.architecture,
    abi.thread_safe ? "TS" : "NTS", abi.debug ? "debug" : "release", abi.compiler,
    `API ${abi.api}`, `Zend API ${abi.zend_api}`, abi.extension_build, abi.zend_extension_build,
  ].filter(Boolean).join(" · ");
}

function isNewerExtension(candidate: string, current: string) {
  const release = /^\d+(?:\.\d+)*$/;
  if (!release.test(candidate) || !release.test(current)) return false;
  const next = candidate.split(".").map(Number);
  const previous = current.split(".").map(Number);
  for (let index = 0; index < Math.max(next.length, previous.length); index += 1) {
    const difference = (next[index] ?? 0) - (previous[index] ?? 0);
    if (difference) return difference > 0;
  }
  return false;
}

export function PhpStack(props: Props) {
  // A project switch must discard the previous project's scope and draft.
  return <ProjectPhpStack key={props.project.id} {...props} />;
}

function ProjectPhpStack(props: Props) {
  const choiceId = useId();
  const scopes = props.project.scopes.filter((scope) => scope.runtime === "php");
  const scope = scopes.find((item) => item.id === props.scopeId) ?? scopes[0];
  if (!scope) return null;
  const selection = scope.selections.find((item) => item.role === "php")?.packageId;
  return <section className="block" aria-label="PHP Stack">
    <h3>PHP Stack</h3>
    <p className="hint">The PHP memcached extension is a client. Manage local Memcached servers and check endpoints in Components.</p>
    <div className="field">
      <label htmlFor={choiceId}>PHP scope</label>
      <select id={choiceId} className="input" value={scope.id} onChange={(event) => props.onScope(event.target.value)}>
        {scopes.map((item) => <option key={item.id} value={item.id}>{item.id} · {item.directory || "."}</option>)}
      </select>
    </div>
    {selection ? <ScopedPhpStack key={JSON.stringify([scope.id, scope.directory, selection])} {...props} scope={scope} /> :
      <section className="block">
        <p className="hint">Select a PHP runtime for {scope.id} before inspecting extensions.</p>
        <button type="button" className="btn" id="choose-php-runtime" onClick={() => props.onDependencies(scope.id)}>Choose runtime</button>
      </section>}
  </section>;
}

function ScopedPhpStack({ project, scope, enabled, activity, onActivity, refreshProjects }: Props & { scope: Scope }) {
  const load = useCallback(() => api.phpStatusScoped(project.id, scope.id), [project.id, scope.id]);
  const resource = useResource(load, { enabled });
  const [draft, setDraft] = useState<PhpExtensionArtifact[] | null>(null);
  const [applying, setApplying] = useState(false);
  const [installing, setInstalling] = useState<string | null>(null);
  const [applyError, setApplyError] = useState("");
  const [downloadError, setDownloadError] = useState("");
  const [restarted, setRestarted] = useState<string[] | null>(null);
  const status = resource.value;
  const active = status?.profile?.extensions ?? [];
  const activeIds = active.map(({ id }) => id);
  const activeByName = new Map(active.map((item) => [item.name.toLowerCase(), item]));
  const selected = draft ?? active;
  const selectedIds = selected.map(({ id }) => id);
  const inventory = status?.inventory ?? [];
  const inventoryById = new Map(inventory.map((item) => [item.id, item]));
  const stale = active.filter(({ id }) => !inventoryById.has(id));
  const missingFromDraft = selected.filter(({ id }) => !inventoryById.has(id) && !activeIds.includes(id));
  const invalid = selectedIds.some((id) => !inventoryById.has(id));
  const dirty = selectedIds.length !== activeIds.length || selectedIds.some((id) => !activeIds.includes(id));
  const busy = applying || installing !== null;
  const disabled = !enabled || busy || resource.loading || Boolean(resource.error);
  const workers = project.services.filter((service) => service.scopeId === scope.id && ["starting", "running"].includes(service.state));

  function toggle(item: PhpExtensionArtifact, checked: boolean) {
    const name = item.name.toLowerCase();
    setDraft(checked
      ? [...selected.filter((candidate) => candidate.name.toLowerCase() !== name), item]
      : selected.filter(({ id }) => id !== item.id));
    setApplyError("");
    setRestarted(null);
  }

  async function apply() {
    setApplying(true);
    setApplyError("");
    setRestarted(null);
    try {
      const applied = await api.phpApplyProfileScoped(project.id, scope.id, selectedIds);
      resource.update(() => applied);
      setDraft(null);
      setRestarted(applied.restarted_workers ?? []);
    } catch (error) {
      setApplyError(errorText(error));
      resource.refresh();
    } finally {
      setApplying(false);
      refreshProjects();
    }
  }

  async function download(item: CatalogItem) {
    setInstalling(item.id);
    setDownloadError("");
    try {
      await activity.startPhpExtension(project.id, scope.id, item);
    } catch (error) {
      setDownloadError(errorText(error));
    } finally {
      setInstalling(null);
      resource.refresh();
    }
  }

  const available = status?.available.filter((item) => !inventoryById.has(`downloaded-${item.package.sha256}`)) ?? [];
  const incompatible = status?.incompatible ?? [];
  function previousVersion(name: string, version: string) {
    const installed = activeByName.get(name.toLowerCase());
    return installed && isNewerExtension(version, installed.version) ? installed.version : undefined;
  }
  const installedUpdates = inventory.flatMap((item) => {
    const previous = previousVersion(item.name, item.version);
    return previous ? [{ item, previous }] : [];
  });
  const downloadUpdates = available.flatMap((item) => {
    const previous = previousVersion(item.name, item.package.version);
    return previous ? [{ item, previous }] : [];
  });
  const otherDownloads = available.filter((item) => !previousVersion(item.name, item.package.version));
  const completedDownload = activity.entries.find((entry) => entry.state === "succeeded"
    && available.some((item) => item.package.id === entry.operation?.catalogId))?.id;
  useEffect(() => {
    if (enabled && !busy && completedDownload) resource.refresh();
  }, [enabled, busy, completedDownload, resource.refresh]);

  function downloadRow(item: PhpExtensionDownload, previous?: string) {
    const pending = activity.installing(item.package.id) || installing === item.package.id;
    const task = activity.entries.find((entry) => entry.operation?.catalogId === item.package.id && entry.state === "running");
    return <li key={item.package.id} className="php-extension-row">
      <div>
        <strong>{item.name}</strong> <span className="meta">{previous && `${previous} → `}{item.package.version}</span>
        <div className="hint php-extension-detail">{item.kind === "zend_extension" ? "Zend extension" : "PHP extension"} · <span className="mono">{item.library}</span></div>
      </div>
      <div className="row">
        <button type="button" className="btn" disabled={disabled || pending} aria-label={`Download ${item.name} ${item.package.version}`}
          onClick={() => void download(item.package)}>{pending ? "Downloading…" : "Download"}</button>
        {task && <button type="button" className="btn ghost" onClick={() => onActivity(task.id)}>View activity</button>}
        {task && <button type="button" className="btn ghost" disabled={!enabled || task.cancelling}
          onClick={() => void activity.cancel(task.id)}>{task.cancelling ? "Cancelling…" : "Cancel"}</button>}
      </div>
    </li>;
  }

  return <>
    {!enabled && <p className="hint" role="status">Connect to the engine to manage PHP extensions.</p>}
    {resource.loading && <p className="hint" role="status">{status ? "Refreshing PHP extensions…" : "Inspecting the selected PHP runtime…"}</p>}
    {resource.error && <p className="action-error" role="alert">Could not inspect PHP in {scope.id}. {resource.error}{" "}
      <button type="button" className="btn" disabled={!enabled || resource.loading || busy} onClick={resource.refresh}>Retry PHP inspection</button>
    </p>}
    {status && <>
      <section className="block" aria-label="PHP runtime">
        <h3>PHP runtime</h3>
        <p className="hint"><span className="mono">{abiDetails(status.identity)}</span></p>
        {status.limitations && <p className="hint">{status.limitations}</p>}
        {available.length > 0 && <p className="hint">Downloading a new extension requires network access to its source.</p>}
        {!resource.error && <button type="button" className="btn ghost" disabled={disabled} onClick={resource.refresh}>Refresh extensions</button>}
      </section>
      <section className="block" aria-label="Extension profile">
        <h3>Extension profile</h3>
        <p className="hint">{status.profile
          ? <>Saved revision <span className="mono">{status.profile.revision}</span> · {active.length} selected</>
          : "No saved extension profile for this scope."}</p>
        {stale.length > 0 && <p className="hint">Some saved extensions are missing from the installed inventory. Clear them or select an installed replacement before applying.</p>}
        {inventory.length + stale.length + missingFromDraft.length === 0 && <p className="empty">Install a compatible extension from the catalog below to add it to this profile.</p>}
        {dirty && <p className="hint">{selectedIds.length} selected for the candidate profile.</p>}
        {dirty && invalid && <p className="hint">Clear unavailable extensions before applying.</p>}
        <div className="row">
          {workers.length ? <ConfirmAction key={JSON.stringify(selectedIds)} className="btn primary"
            label="Apply profile" confirmLabel="Apply profile and restart workers" disabled={disabled || !dirty || invalid}
            consequence={`Applying the profile probes selected extensions and may restart ${workers.map((service) => service.id).join(", ")}.`}
            onConfirm={() => void apply()} /> :
            <button type="button" className="btn primary" disabled={disabled || !dirty || invalid} onClick={() => void apply()}>
              Apply profile
            </button>}
          <button type="button" className="btn ghost" disabled={busy || draft === null} onClick={() => {
            setDraft(null);
            setApplyError("");
          }}>Discard changes</button>
        </div>
        {applying && <p className="hint" role="status">Applying the PHP profile for {scope.id}…</p>}
        {restarted && <p className="hint" role="status">{restarted.length
          ? `Profile applied. Restarted PHP workers: ${restarted.join(", ")}.`
          : "Profile applied. No PHP workers restarted."}</p>}
        {applyError && <p className="action-error" role="alert">{applyError}</p>}
        {inventory.length + stale.length + missingFromDraft.length > 0 && <ul className="php-extension-list php-extension-inventory" aria-label="Extension inventory" tabIndex={0}>
          {[...inventory, ...stale, ...missingFromDraft].map((item) => {
            const missing = !inventoryById.has(item.id);
            const checked = selectedIds.includes(item.id);
            const saved = activeIds.includes(item.id);
            const label = missing ? "Unavailable" : saved ? "Enabled" : "Installed · inactive";
            return <li key={item.id} className="php-extension-row">
              <div>
                <label className="php-extension-choice">
                  <input type="checkbox" checked={checked} disabled={disabled || (missing && !checked)}
                    onChange={(event) => toggle(item, event.target.checked)} />
                  <span>{item.name} <span className="meta">{item.version}</span></span>
                </label>
                <div className="hint php-extension-detail">
                  {item.kind === "zend_extension" ? "Zend extension" : "PHP extension"} · <span className="mono">{item.library}</span>
                  {item.dependencies.length > 0 && <div>Native libraries · {item.dependencies.join(", ")}</div>}
                  {missing && <div>Saved with <span className="mono">{abiDetails(item.abi)}</span></div>}
                </div>
              </div>
              <span className={missing ? "pill warn" : saved ? "pill pos" : "pill"}>{label}</span>
            </li>;
          })}
        </ul>}
      </section>
      <section className="block" aria-label="Extension updates">
        <h3>Extension updates</h3>
        {installedUpdates.length + downloadUpdates.length === 0
          ? <p className="empty">No newer compatible versions found for this scope’s enabled extensions.</p>
          : <>
            <p className="hint">Download a compatible version or select an installed update, then apply the extension profile.</p>
            <ul className="php-extension-list">
              {installedUpdates.map(({ item, previous }) => {
                const selected = selectedIds.includes(item.id);
                return <li key={item.id} className="php-extension-row">
                  <div><strong>{item.name}</strong> <span className="meta">{previous} → {item.version}</span></div>
                  <button type="button" className="btn" disabled={disabled || selected}
                    onClick={() => toggle(item, true)}>{selected ? "Selected for profile" : "Select update"}</button>
                </li>;
              })}
              {downloadUpdates.map(({ item, previous }) => downloadRow(item, previous))}
            </ul>
          </>}
        {downloadError && <p className="action-error" role="alert">{downloadError}</p>}
      </section>
      <section className="block" aria-label="Extension downloads">
        <h3>Extension downloads</h3>
        {otherDownloads.length === 0 && <p className="empty">No additional compatible downloads in the catalog.</p>}
        <ul className="php-extension-list">
          {otherDownloads.map((item) => downloadRow(item))}
        </ul>
        {incompatible.length > 0 && <details className="block">
          <summary>Incompatible downloads ({incompatible.length})</summary>
          <ul className="php-extension-list">
            {incompatible.map((item) => <li key={item.package.id} className="php-extension-row">
              <div>
                <strong>{item.name}</strong> <span className="meta">{item.package.version}</span>
                <div className="hint php-extension-detail">Requires <span className="mono">{abiDetails(item.abi)}</span></div>
                <div className="hint php-extension-detail">Selected runtime <span className="mono">{abiDetails(status.identity)}</span></div>
              </div>
              <span className="pill warn">ABI mismatch</span>
            </li>)}
          </ul>
        </details>}
      </section>
    </>}
  </>;
}
