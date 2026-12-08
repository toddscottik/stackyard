import { Fragment, useEffect, useRef, useState } from "react";
import { api, errorText, formatProgress, type CatalogItem, type Installed, type PackageUse, type Project, type UpdateNotice } from "../api";
import { useAction } from "../useAction";
import type { ActivityController } from "./Activity";
import { Memcached } from "./Memcached";
import "./components.css";

const tabs = ["Inventory", "Updates", "Memcached"] as const;
type ComponentsTab = typeof tabs[number];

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

function ComponentPath({ path }: { path: string }) {
  return <>{path.split(/(?<=[/\\])/).map((part, index) => (
    <Fragment key={index}>{index > 0 && <wbr />}{part}</Fragment>
  ))}</>;
}

function referenceLabels(uses: PackageUse[], projects: Project[]) {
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
  const [tab, setTab] = useState<ComponentsTab>("Inventory");
  const tabButtons = useRef<(HTMLButtonElement | null)[]>([]);
  const { states, run } = useAction();
  const [expandedPackage, setExpandedPackage] = useState<string | null>(null);
  const [confirmation, setConfirmation] = useState<{ packageId: string; action: "default" | "remove" } | null>(null);
  const [registrationOpen, setRegistrationOpen] = useState(false);
  const [inventoryResult, setInventoryResult] = useState("");
  const [notices, setNotices] = useState<UpdateNotice[] | null>(null);
  const installedIds = new Set(packages.map((item) => item.id));
  const availablePackages = catalog.filter((item) => !installedIds.has(item.id));
  const inventoryGroups = groups.map(([kind, heading]) => ({
    kind,
    heading,
    installed: packages.filter((item) => item.kind === kind),
    available: availablePackages.filter((item) => item.kind === kind),
  })).filter(({ installed, available }) => installed.length || available.length);
  const checking = states.updates;
  const catalogById = new Map(catalog.map((item) => [item.id, item]));
  function updateKind(notice: UpdateNotice) {
    if (notice.kind === "installable" || notice.kind === "news") return catalogById.get(notice.subject)?.kind;
    return undefined;
  }
  const updateGroups = [
    { heading: "Runtime updates", kind: "runtime" },
    { heading: "Tool updates", kind: "tool" },
  ].map((group) => ({ ...group, notices: notices?.filter((notice) => updateKind(notice) === group.kind) ?? [] }))
    .filter((group) => group.notices.length > 0);
  const otherNotices = notices?.filter((notice) => {
    const kind = updateKind(notice);
    return notice.kind !== "dependency" && kind !== "runtime" && kind !== "tool";
  });
  useEffect(() => {
    if (roleTarget) {
      setTab("Inventory");
      setRegistrationOpen(true);
    }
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
    const name = roleName(item.name);
    const installButton = !pending && (
      <button type="button" className="btn"
        aria-label={`Install ${notice ? "update for " : ""}${name} ${item.version}`}
        disabled={!activity.ready} onClick={() => void run(`install:${item.id}`, async () => {
          await activity.startInstall(item);
          onRefresh();
        })}>
        {notice ? "Install update" : "Install"}
      </button>
    );
    const progress = operation && (
      <div role="status">
        <p className="hint">{operation.message} · {formatProgress(operation.bytes, operation.total)}</p>
        <progress aria-label={`Installing ${name} ${item.version}`} max={operation.total || undefined} value={operation.total ? operation.bytes : undefined} />
      </div>
    );
    const activityButton = entry && <button type="button" className="btn ghost" onClick={() => onActivity(entry.id)}>View activity</button>;
    const error = installError && !pending && <p className="error" role="alert">{installError}</p>;
    const cancelled = !pending && entry?.state === "cancelled";
    if (notice) {
      return (
        <li key={`${notice.kind}:${notice.subject}`} className="component-entry">
          <div className="component-entry-heading">
            <span><strong>{name}</strong> <span className="mono">{item.version}</span></span>
            <span className={pending ? "pill warn" : "pill"}>{status}</span>
          </div>
          <p className="hint mono">{item.target}</p>
          <p className="hint">{notice.detail}</p>
          {progress}
          <div className="row component-actions">{installButton}{activityButton}</div>
          {error}
        </li>
      );
    }
    return (
      <Fragment key={item.id}>
        <tr>
          <th scope="row">{name}</th>
          <td className="mono" title={item.target}>{item.version}</td>
          <td>Catalog</td>
          <td>—</td>
          <td className="inventory-row-action">{pending ? <span role="status">{status}</span> : installButton}</td>
        </tr>
        {(progress || error || cancelled || activityButton) && (
          <tr className="inventory-detail">
            <td colSpan={5}>
              {progress}
              {error}
              {cancelled && <p className="hint">{status}</p>}
              {activityButton}
            </td>
          </tr>
        )}
      </Fragment>
    );
  }

  function installedRow(item: Installed) {
    const name = roleName(item.name);
    const refs = uses?.filter((use) => use.packageId === item.id);
    const labels = referenceLabels(refs ?? [], projects);
    const currentDefault = refs?.some((ref) => ref.projectId === "default" && ref.scopeId === null && ref.role === item.name);
    const protectedReason = item.source === "existing"
      ? "The original installation is managed outside Stackyard."
      : labels.length > 0
        ? "Change the selections or instances using this version before removing it."
        : !item.removable
          ? "This package is protected by the engine."
          : "";
    const count = labels.length - Number(currentDefault ?? false);
    const referenceCount = `${count} reference${count === 1 ? "" : "s"}`;
    const usage = !refs ? "Unavailable" : [currentDefault && "Global default", count > 0 && referenceCount].filter(Boolean).join(" · ") || "Unused";
    const canSetDefault = roles.some(([id]) => id === item.name) && !currentDefault;
    const canRemove = !protectedReason;
    const expanded = expandedPackage === item.id;
    const action = confirmation?.packageId === item.id && referencesReady ? confirmation.action : null;
    const defaultAction = states[`default:${item.id}`];
    const removeAction = states[`remove:${item.id}`];
    const busy = defaultAction?.pending || removeAction?.pending;
    const detailId = `inventory-detail-${encodeURIComponent(item.id)}`;
    const detailsButtonId = `${detailId}-toggle`;
    const triggerId = (kind: "default" | "remove") => `${detailId}-${kind}`;
    function cancelConfirmation(kind: "default" | "remove") {
      setConfirmation(null);
      requestAnimationFrame(() => (document.getElementById(triggerId(kind)) ?? document.getElementById(detailsButtonId))?.focus());
    }
    function confirm(kind: "default" | "remove") {
      const active = document.activeElement;
      const focusStartedInDetail = document.getElementById(detailId)?.contains(active);
      void run(`${kind}:${item.id}`, async () => {
        setInventoryResult("");
        if (kind === "default") {
          await api.selectPackage("default", item.id);
          setInventoryResult(`Selected ${name} ${item.version} as the global default.`);
        } else {
          await api.removePackage(item.id);
          setExpandedPackage((id) => id === item.id ? null : id);
          setInventoryResult(`Removed ${name} ${item.version}.`);
        }
        setConfirmation((value) => value?.packageId === item.id ? null : value);
        onRefresh();
        requestAnimationFrame(() => {
          if (focusStartedInDetail && (document.activeElement === active || document.activeElement === document.body)) {
            document.getElementById(kind === "default" ? detailsButtonId : "component-inventory")?.focus();
          }
        });
      });
    }
    return (
      <Fragment key={item.id}>
        <tr className={expanded ? "inventory-expanded" : undefined}>
          <th scope="row">{name}</th>
          <td className="mono">{item.version}</td>
          <td>{item.source === "existing" ? "Existing" : "Managed"}</td>
          <td>{usage}</td>
          <td className="inventory-row-action">
            <button type="button" className="btn ghost disclosure" id={detailsButtonId} aria-expanded={expanded}
              aria-label={`Details for ${name} ${item.version}`} aria-controls={detailId} onClick={() => {
                setConfirmation(null);
                setExpandedPackage(expanded ? null : item.id);
              }}>Details</button>
          </td>
        </tr>
        <tr id={detailId} className="inventory-detail inventory-installed-detail" hidden={!expanded}>
          <td colSpan={5}>
            <div className="inventory-detail-section">
              <h3>Installation</h3>
              <dl className="inventory-facts">
                <dt>Platform</dt><dd className="mono">{item.target}</dd>
                <dt>Location</dt><dd className="mono"><ComponentPath path={item.path || item.launch} /></dd>
                {item.path && item.launch && item.launch !== item.path && (
                  <><dt>Launch file</dt><dd className="mono"><ComponentPath path={item.launch} /></dd></>
                )}
              </dl>
            </div>
            {labels.length > 0 && (
              <div className="inventory-detail-section">
                <h3>Used by</h3>
                <ul className="component-references">
                  {labels.map((label, index) => <li key={index}>{label}</li>)}
                </ul>
              </div>
            )}
            <div className="inventory-detail-section inventory-management">
              <h3>Management</h3>
              {protectedReason && <p className="hint">{protectedReason}</p>}
              {action ? (
                <>
                  <p>{action === "default" ? "Scopes that inherit this global default will use this version."
                    : `Remove ${name} ${item.version} from disk?`}</p>
                  <div className="row component-actions">
                    <button type="button" className="btn" autoFocus disabled={busy} onClick={() => cancelConfirmation(action)}>Cancel</button>
                    <button type="button" className="btn" disabled={busy || (action === "remove" ? !canRemove : !canSetDefault)}
                      onClick={() => confirm(action)}>
                      {action === "default" ? busy ? "Selecting…" : "Confirm default" : busy ? "Removing…" : "Confirm removal"}
                    </button>
                  </div>
                </>
              ) : (canSetDefault || canRemove) && (
                <div className="row component-actions">
                  {canSetDefault && <button type="button" className="btn" id={triggerId("default")}
                    disabled={!referencesReady || busy} onClick={() => setConfirmation({ packageId: item.id, action: "default" })}>
                    Set as global default
                  </button>}
                  {canRemove && <button type="button" className="btn" id={triggerId("remove")}
                    aria-label={`Remove ${name} ${item.version}`} disabled={!referencesReady || busy}
                    onClick={() => setConfirmation({ packageId: item.id, action: "remove" })}>Remove</button>}
                </div>
              )}
              {(defaultAction?.error || removeAction?.error) &&
                <p className="error" role="alert">{defaultAction?.error || removeAction?.error}</p>}
            </div>
          </td>
        </tr>
      </Fragment>
    );
  }

  return (
    <div className="component-layout">
      <div className="workspace-tabs" role="tablist" aria-label="Components sections">
        {tabs.map((item, index) => (
          <button key={item} id={`components-tab-${item}`} ref={(button) => { tabButtons.current[index] = button; }}
            type="button" role="tab" aria-selected={tab === item} aria-controls={`components-panel-${item}`}
            tabIndex={tab === item ? 0 : -1} onClick={() => setTab(item)}
            onKeyDown={(event) => {
              const next = event.key === "ArrowLeft" ? (index - 1 + tabs.length) % tabs.length
                : event.key === "ArrowRight" ? (index + 1) % tabs.length
                : event.key === "Home" ? 0 : event.key === "End" ? tabs.length - 1 : undefined;
              if (next === undefined) return;
              event.preventDefault();
              setTab(tabs[next]);
              tabButtons.current[next]?.focus();
            }}>{item}</button>
        ))}
      </div>

      <section id="components-panel-Inventory" className="pane" role="tabpanel" tabIndex={0}
        aria-labelledby="components-tab-Inventory" hidden={tab !== "Inventory"}>
        <div className="project-panel-heading">
          <h2 id="component-inventory" tabIndex={-1}>Component inventory</h2>
          <div className="row component-tab-actions">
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
        {inventoryResult && <p className="hint" role="status">{inventoryResult}</p>}
        {inventoryReady && (inventoryGroups.length ? (
          <div className="data-table-frame inventory-table-frame">
            <table className="data-table inventory-table" aria-labelledby="component-inventory">
              <thead>
                <tr>
                  <th scope="col">Component</th>
                  <th scope="col">Version</th>
                  <th scope="col">Source</th>
                  <th scope="col">Usage</th>
                  <th scope="col" aria-label="Actions" />
                </tr>
              </thead>
              {inventoryGroups.map(({ kind, heading, installed, available }) => (
                <tbody key={kind}>
                  <tr className="inventory-group"><th scope="rowgroup" colSpan={5}>{heading}</th></tr>
                  {installed.map(installedRow)}
                  {available.map((item) => installRow(item))}
                </tbody>
              ))}
            </table>
          </div>
        ) : <p className="empty">No components in inventory.</p>)}
      </section>
      <section id="components-panel-Updates" className="pane" role="tabpanel" tabIndex={0}
        aria-labelledby="components-tab-Updates" hidden={tab !== "Updates"}>
        <div className="project-panel-heading">
          <h2 id="component-updates">Component updates</h2>
          <button type="button" className="btn primary" disabled={!desktop || checking?.pending} onClick={() => void run("updates", async () => {
            setNotices(null);
            setNotices(await api.updates());
          })}>{checking?.pending ? "Checking catalog…" : "Check updates"}</button>
        </div>
        <p className="hint">Check the bundled catalog for versions you can install alongside your current components.</p>
        {checking?.error && <p className="error" role="alert">{checking.error}</p>}
        {notices && !updateGroups.length && !otherNotices?.length &&
          <p className="empty" role="status">No updates in the bundled catalog.</p>}
        {updateGroups.map(({ kind, heading, notices: updates }) => (
          <section className="component-group" key={kind} aria-labelledby={`updates-${kind}`}>
            <h3 id={`updates-${kind}`}>{heading}</h3>
            <ul className="slips">
              {updates.map((notice) => {
                const item = catalogById.get(notice.subject);
                if (item && notice.kind === "installable" && !installedIds.has(item.id)) return installRow(item, notice);
                return <Notice key={`${notice.kind}:${notice.subject}`} notice={notice}
                  name={item && `${roleName(item.name)} ${item.version}`}
                  installed={Boolean(item && installedIds.has(item.id))} />;
              })}
            </ul>
          </section>
        ))}
        <p className="hint">Use Manage packages in a project to update its packages, or PHP Stack to update its extensions.</p>
        {!!otherNotices?.length && <details className="component-group">
          <summary>Other notices ({otherNotices.length})</summary>
          <ul className="slips">
            {otherNotices.map((notice) => <Notice key={`${notice.kind}:${notice.subject}`} notice={notice} />)}
          </ul>
        </details>}
      </section>

      <div id="components-panel-Memcached" role="tabpanel" tabIndex={0} aria-labelledby="components-tab-Memcached"
        hidden={tab !== "Memcached"}>
        <Memcached enabled={desktop} visible={visible && tab === "Memcached"} engineId={engineId}
          packages={packages} onRefresh={onRefresh} />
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
