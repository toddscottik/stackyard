import { useEffect, useState } from "react";
import { api, errorText, formatProgress, type CatalogItem, type Installed, type PackageUse, type Project, type UpdateNotice } from "../api";
import { useAction } from "../useAction";
import type { ActivityController } from "./Activity";
import { Memcached } from "./Memcached";
import "./components.css";

const groups = [
  ["runtime", "Runtimes"],
  ["tool", "Tools"],
  ["server", "Servers"],
] as const;

const roles = [
  ["node", "Node.js"], ["python", "Python"], ["php", "PHP"],
  ["pnpm", "pnpm"], ["uv", "uv"], ["composer", "Composer"],
  ["apache", "Apache"], ["mysql", "MySQL"], ["postgres", "PostgreSQL"],
] as const;

function roleName(role: string) {
  return roles.find(([id]) => id === role)?.[1] ?? role;
}

type Candidate = { role: string; path: string };

type Props = {
  catalog: CatalogItem[];
  packages: Installed[];
  projects: Project[];
  uses: PackageUse[] | undefined;
  desktop: boolean;
  inventoryReady: boolean;
  visible: boolean;
  engineId: number | null;
  activity: ActivityController;
  onActivity: (id?: string) => void;
  roleTarget?: string;
  onDataSettings: () => void;
  onRefresh: () => void;
};

function useLabels(uses: PackageUse[], projects: Project[]) {
  return uses.map(({ projectId, scopeId, role }) => {
    if (role === "cache instance") return `Cache instance ${projectId}`;
    if (role === "database instance") return `Database instance ${projectId}`;
    const owner = projectId === "default"
      ? "Global default"
      : projects.find((project) => project.id === projectId)?.name ?? projectId;
    return [owner, scopeId, roleName(role)].filter(Boolean).join(" · ");
  });
}

function ExistingComponent({ desktop, packages, onRefresh, roleTarget }: Pick<Props, "desktop" | "packages" | "onRefresh" | "roleTarget">) {
  const [role, setRole] = useState(roleTarget || "python");
  const [path, setPath] = useState("");
  const [version, setVersion] = useState("");
  const [result, setResult] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");
  const [candidates, setCandidates] = useState<Candidate[] | null>(null);
  const existing = packages.some((item) => item.source === "existing" && item.id === `existing-${role}`);

  function choose(candidate: Candidate) {
    setRole(candidate.role);
    setPath(candidate.path);
    setVersion("");
    setResult("");
    setError("");
  }

  useEffect(() => {
    if (!roleTarget || !roles.some(([id]) => id === roleTarget)) return;
    choose({ role: roleTarget, path: "" });
    const frame = requestAnimationFrame(() => document.getElementById("existing-role")?.focus());
    return () => cancelAnimationFrame(frame);
  }, [roleTarget]);

  async function act(action: string, operation: () => Promise<void>) {
    if (busy) return;
    setBusy(action);
    setError("");
    setResult("");
    try { await operation(); }
    catch (err) { setError(errorText(err)); }
    finally { setBusy(""); }
  }

  const disabled = !desktop || !!busy;

  return (
    <section className="pane" aria-labelledby="existing-heading">
      <h2 id="existing-heading">Use an existing component</h2>
      <p className="hint">Validate a component you already trust. Validation runs its version check.</p>
      <button type="button" className="btn" disabled={disabled} onClick={() => void act("discover", async () => {
        setCandidates(null);
        setCandidates(await api.discoverComponents());
      })}>
        {busy === "discover" ? "Discovering…" : "Discover components"}
      </button>
      {candidates?.length === 0 && <p className="empty" role="status">No supported components found. Browse or enter a path below.</p>}
      {!!candidates?.length && (
        <ul className="slips component-candidates" aria-label="Discovered components">
          {candidates.map((candidate) => (
            <li key={JSON.stringify([candidate.role, candidate.path])}>
              <button type="button" className="btn" disabled={disabled} onClick={() => choose(candidate)}>
                {roleName(candidate.role)} <span className="mono">{candidate.path}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      <form className="component-existing-form" onSubmit={(event) => {
        event.preventDefault();
        if (disabled || !path.trim()) return;
        void act("validate", async () => {
          setVersion("");
          setVersion(await api.validateComponent(role, path.trim()));
        });
      }}>
        <div className="field">
          <label htmlFor="existing-role">Component</label>
          <select id="existing-role" className="input" value={role} disabled={disabled} onChange={(event) => choose({ role: event.target.value, path })}>
            {roles.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
          </select>
        </div>
        <div className="field">
          <label htmlFor="existing-path">File path</label>
          <div className="component-path-field">
            <input id="existing-path" className="input" value={path} disabled={disabled} onChange={(event) => choose({ role, path: event.target.value })} />
            <button type="button" className="btn" disabled={disabled} onClick={() => void act("browse", async () => {
              const selected = await api.pickComponentFile();
              if (selected) choose({ role, path: selected });
            })}>
              Browse…
            </button>
          </div>
          {role === "composer" && <p className="hint">Choose composer.phar. Validation uses the default PHP runtime.</p>}
        </div>
        {version && <p className="hint" role="status">Validated {roleName(role)} {version}.</p>}
        {existing && <p className="hint">An existing {roleName(role)} is already recorded. Its location is shown in the inventory.</p>}
        <div className="row component-actions">
          <button type="submit" className="btn" disabled={disabled || !path.trim()}>
            {busy === "validate" ? "Validating…" : "Validate"}
          </button>
          <button type="button" className="btn primary" disabled={disabled || !version || existing} onClick={() => void act("record", async () => {
            await api.useExisting(role, path.trim());
            choose({ role, path: "" });
            setResult(`Recorded existing ${roleName(role)}.`);
            onRefresh();
          })}>
            {busy === "record" ? "Recording…" : "Record existing"}
          </button>
        </div>
      </form>
      {result && <p className="hint" role="status">{result}</p>}
      {error && <p className="error" role="alert">{error}</p>}
    </section>
  );
}

export function Components({ catalog, packages, desktop, inventoryReady, visible, engineId, projects, uses, activity, onActivity, onDataSettings, onRefresh, roleTarget }: Props) {
  const { states, run } = useAction();
  const [confirmDefault, setConfirmDefault] = useState<string | null>(null);
  const [confirmRemoval, setConfirmRemoval] = useState<string | null>(null);
  const [registrationOpen, setRegistrationOpen] = useState(false);
  const [inventoryResult, setInventoryResult] = useState("");
  const [notices, setNotices] = useState<UpdateNotice[] | null>(null);
  const installedIds = new Set(packages.map((item) => item.id));
  const checking = states.updates;
  const catalogById = new Map(catalog.map((item) => [item.id, item]));
  function updateKind(notice: UpdateNotice) {
    if (notice.kind === "installable" || notice.kind === "news") return catalogById.get(notice.subject)?.kind;
    return undefined;
  }
  const otherNotices = notices?.filter((notice) => {
    const kind = updateKind(notice);
    return notice.kind !== "dependency" && kind !== "runtime" && kind !== "tool";
  });
  useEffect(() => {
    if (roleTarget) setRegistrationOpen(true);
  }, [roleTarget]);
  const referencesReady = desktop && uses !== undefined;

  function installRow(item: CatalogItem, notice?: UpdateNotice) {
    const entries = activity.entries.filter((entry) => entry.operation?.catalogId === item.id);
    const active = entries.find((entry) => entry.state === "running");
    const entry = active ?? entries[0];
    const install = states[`install:${item.id}`];
    const pending = install?.pending || activity.installing(item.id);
    const operation = active?.operation;
    const status = active?.cancelling ? "Cancelling…" : pending ? "Installing…" : entry?.state === "cancelled" ? "Install cancelled" : entry?.state === "failed" ? "Install failed" : "Available";
    const installError = install?.error || (entry?.state === "failed" ? entry.message : "");
    return (
      <li key={notice ? `${notice.kind}:${notice.subject}` : item.id} className="component-entry">
        <div className="component-entry-heading">
          <span><strong>{item.name}</strong> <span className="mono">{item.version}</span></span>
          <span className={pending ? "pill warn" : "pill"}>{status}</span>
        </div>
        <p className="hint"><span className="mono">{item.target}</span></p>
        {notice && <p className="hint">{notice.detail}</p>}
        {operation && (
          <div role="status">
            <p className="hint">{operation.message} · {formatProgress(operation.bytes, operation.total)}</p>
            <progress aria-label={`Installing ${item.name} ${item.version}`} max={operation.total || undefined} value={operation.total ? operation.bytes : undefined} />
          </div>
        )}
        <div className="row component-actions">
          {!pending && (
            <button type="button" className="btn" aria-label={`Install ${notice ? "update for " : ""}${item.name} ${item.version}`} disabled={!activity.ready} onClick={() => void run(`install:${item.id}`, async () => {
              await activity.startInstall(item);
              onRefresh();
            })}>
              {notice ? "Install update" : "Install"}
            </button>
          )}
          {entry && <button type="button" className="btn" onClick={() => onActivity(entry.id)}>View activity</button>}
        </div>
        {installError && !pending && <p className="error" role="alert">{installError}</p>}
      </li>
    );
  }

  return (
    <div className="pair component-layout">

      <section className="pane" aria-labelledby="component-inventory">
        <div className="projects-toolbar">
          <h2 id="component-inventory">Component inventory</h2>
          <div className="row">
            <button type="button" className="btn primary" disabled={!desktop} aria-expanded={registrationOpen}
              aria-controls="existing-registration" onClick={() => {
                setRegistrationOpen((open) => !open);
                if (!registrationOpen) requestAnimationFrame(() => document.getElementById("existing-role")?.focus());
              }}>Add existing component</button>
            <button type="button" className="btn" onClick={onDataSettings}>Package cleanup</button>
          </div>
        </div>
        <div id="existing-registration" hidden={!registrationOpen}>
          <ExistingComponent roleTarget={roleTarget} desktop={desktop} packages={packages} onRefresh={onRefresh} />
        </div>
        {!desktop && <p className="empty">Connect to the engine to manage components.</p>}
        {inventoryReady && catalog.some((item) => !installedIds.has(item.id)) && <p className="hint">
          Installing a version from the catalog requires a download. Installed versions remain usable offline.
        </p>}
        {inventoryResult && <p className="hint" role="status">{inventoryResult}</p>}
        {inventoryReady && groups.map(([kind, heading]) => {
          const installed = packages.filter((item) => item.kind === kind);
          const available = catalog.filter((item) => item.kind === kind && !installedIds.has(item.id));
          return (
            <section key={kind} className="component-group" aria-labelledby={`components-${kind}`}>
              <h3 id={`components-${kind}`}>{heading}</h3>
              {!installed.length && !available.length && <p className="empty">Record an existing component if you have a compatible executable.</p>}
              <ul className="slips">
                {installed.map((item) => {
                  const refs = uses?.filter((use) => use.packageId === item.id);
                  const labels = useLabels(refs ?? [], projects);
                  const protectedReason = item.source === "existing"
                    ? "The original installation is managed outside Stackyard."
                    : labels.length > 0
                      ? "Change the selections or instances using this version before removing it."
                      : !item.removable
                        ? "This package is protected by the engine."
                        : "";
                  const currentDefault = refs?.some((ref) => ref.projectId === "default" && ref.scopeId === null && ref.role === item.name);
                  const defaultAction = states[`default:${item.id}`];
                  const status = states[`remove:${item.id}`];
                  const confirming = confirmRemoval === item.id;
                  return (
                    <li key={item.id} className="component-entry">
                      <div className="component-entry-heading">
                        <span><strong>{item.name}</strong> <span className="mono">{item.version}</span></span>
                        <span className="pill">{item.source === "existing" ? "Existing" : "Managed · installed"}</span>
                      </div>
                      <p className="hint">{refs ? labels.length ? `Used by ${labels.length} selection${labels.length === 1 ? "" : "s"}` : "Unused" : "Usage unavailable"}</p>
                      <details>
                        <summary>Paths and references</summary>
                        <p className="hint"><span className="mono">{item.target}</span></p>
                      <p className="hint">Location <span className="mono">{item.path || item.launch}</span></p>
                      {item.launch && item.launch !== item.path && (
                        <p className="hint">Launch file <span className="mono">{item.launch}</span></p>
                      )}
                      {labels.length > 0 ? (
                        <>
                          <p className="hint">Used by</p>
                          <ul className="component-references">{labels.map((label, index) => <li key={index}>{label}</li>)}</ul>
                        </>
                      ) : refs && <p className="hint">No recorded references.</p>}
                        {protectedReason && <p className="hint">{protectedReason}</p>}
                      </details>
                      {roles.some(([id]) => id === item.name) && !currentDefault && (
                        <div className="row component-actions">
                          {confirmDefault === item.id && referencesReady ? (
                            <>
                              <span className="component-confirm">Scopes that inherit this global default will use this version.</span>
                              <button type="button" className="btn" disabled={defaultAction?.pending} onClick={() => void run(`default:${item.id}`, async () => {
                                setInventoryResult("");
                                await api.selectPackage("default", item.id);
                                setConfirmDefault(null);
                                setInventoryResult(`Selected ${item.name} ${item.version} as the global default.`);
                                onRefresh();
                              })}>
                                {defaultAction?.pending ? "Selecting…" : "Confirm default"}
                              </button>
                              <button type="button" className="btn" disabled={defaultAction?.pending} onClick={() => setConfirmDefault(null)}>Cancel</button>
                            </>
                          ) : (
                            <button type="button" className="btn" disabled={!referencesReady || defaultAction?.pending} onClick={() => {
                              setConfirmRemoval(null);
                              setConfirmDefault(item.id);
                            }}>
                              Set as global default
                            </button>
                          )}
                        </div>
                      )}
                      {defaultAction?.error && <p className="error" role="alert">{defaultAction.error}</p>}
                      {!protectedReason && (
                        <div className="row component-actions">
                          {confirming && referencesReady ? (
                            <>
                              <span className="component-confirm">Remove this managed version from disk?</span>
                              <button type="button" className="btn" disabled={status?.pending} onClick={() => void run(`remove:${item.id}`, async () => {
                                setInventoryResult("");
                                await api.removePackage(item.id);
                                setConfirmRemoval(null);
                                setInventoryResult(`Removed ${item.name} ${item.version}.`);
                                onRefresh();
                              })}>
                                {status?.pending ? "Removing…" : "Confirm removal"}
                              </button>
                              <button type="button" className="btn" disabled={status?.pending} onClick={() => setConfirmRemoval(null)}>Cancel</button>
                            </>
                          ) : (
                            <button type="button" className="btn" aria-label={`Remove ${item.name} ${item.version}`} disabled={!referencesReady || status?.pending} onClick={() => {
                              setConfirmDefault(null);
                              setConfirmRemoval(item.id);
                            }}>
                              {status?.pending ? "Removing…" : "Remove"}
                            </button>
                          )}
                        </div>
                      )}
                      {status?.error && <p className="error" role="alert">{status.error}</p>}
                    </li>
                  );
                })}
                {available.map((item) => installRow(item))}
              </ul>
            </section>
          );
        })}
      </section>
      <div className="component-sidebar">
        <section className="pane" aria-labelledby="component-updates">
          <h2 id="component-updates" tabIndex={-1}>Component updates</h2>
          <p className="hint">Check the bundled catalog. Install a version alongside the current one, then select it for a scope under Manage packages.</p>
          <button type="button" className="btn" disabled={!desktop || checking?.pending} onClick={() => void run("updates", async () => {
            setNotices(null);
            setNotices(await api.updates());
          })}>{checking?.pending ? "Checking catalog…" : "Check updates"}</button>
          {checking?.error && <p className="error" role="alert">{checking.error}</p>}
          {notices && ([["runtime", "Runtime updates"], ["tool", "Tool updates"]] as const).map(([kind, heading]) => {
            const updates = notices?.filter((notice) => updateKind(notice) === kind);
            return <section className="component-group" key={kind} aria-labelledby={`updates-${kind}`}>
              <h3 id={`updates-${kind}`}>{heading}</h3>
              {updates?.length === 0 && <p className="empty" role="status">No updates in the bundled catalog.</p>}
              {!!updates?.length && <ul className="slips">
                {updates.map((notice) => {
                  const item = catalogById.get(notice.subject);
                  if (item && notice.kind === "installable" && !installedIds.has(item.id)) return installRow(item, notice);
                  return <Notice key={`${notice.kind}:${notice.subject}`} notice={notice}
                    name={item && `${roleName(item.name)} ${item.version}`}
                    installed={Boolean(item && installedIds.has(item.id))} />;
                })}
              </ul>}
            </section>;
          })}
          <p className="hint">Use Manage packages in a project to update its packages, or PHP Stack to update its extensions.</p>
          {!!otherNotices?.length && <details className="component-group">
            <summary>Other notices ({otherNotices.length})</summary>
            <ul className="slips">
              {otherNotices.map((notice) => <Notice key={`${notice.kind}:${notice.subject}`} notice={notice} />)}
            </ul>
          </details>}
        </section>
        <details className="pane">
          <summary>Memcached</summary>
          <Memcached enabled={desktop} visible={visible} engineId={engineId} packages={packages} onRefresh={onRefresh} />
        </details>
      </div>
    </div>
  );
}

function Notice({ notice, name, installed = false }: { notice: UpdateNotice; name?: string; installed?: boolean }) {
  return <li className="component-entry">
    <div className="component-entry-heading">
      <strong>{name ?? notice.subject}</strong>
      <span className="pill">{installed ? "Installed" : notice.kind === "news" && name ? "Compatibility notice" : notice.kind}</span>
    </div>
    <p className="hint">{installed ? "Select this version in the project’s Packages panel." : notice.detail}</p>
  </li>;
}
