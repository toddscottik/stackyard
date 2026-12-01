import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from "react";
import { api, type Databases, type Front, type Installed, type Project } from "../api";
import { recalled, remember } from "../preferences";
import { useAction } from "../useAction";
import { useResource } from "../useResource";
import type { ActivityController } from "./Activity";
import { Logs } from "./Logs";
import { PhpStack } from "./PhpStack";
import { ProjectConfiguration, ProjectImport } from "./ProjectConfiguration";
import { ProjectDatabases } from "./ProjectDatabases";
import "./project-configuration.css";

function projectState(project: Project) {
  const states = project.services.map((service) => service.state);
  for (const state of ["starting", "orphaned", "failed", "running", "invalid"]) {
    if (states.includes(state)) return state;
  }
  return project.services.length === 0 ? "empty" : "stopped";
}

function pill(state: string) {
  if (state === "running") return "pill pos";
  if (state === "starting") return "pill warn";
  if (["orphaned", "failed", "invalid"].includes(state)) return "pill neg";
  return "pill";
}

function lifecycleActions(project: Project) {
  const states = project.services.map((service) => service.state);
  if (states.includes("starting")) return [{ label: "Cancel start", invoke: api.cancelStart }];
  if (states.includes("orphaned")) return [{ label: "Stop", invoke: api.stopProject }];
  if (states.includes("running")) {
    return [{ label: "Stop", invoke: api.stopProject }, { label: "Restart", invoke: api.restartProject }];
  }
  if (states.length && !states.includes("invalid")) return [{ label: "Start", invoke: api.startProject }];
  return [];
}

type WorkspaceProps = {
  project: Project;
  packages: Installed[];
  front: Front | null;
  enabled: boolean;
  visible: boolean;
  onProject: (project: Project) => void;
  onFront: (front: Front) => void;
  refreshProjects: () => void;
  activity: ActivityController;
  onActivity: () => void;
  databases: Databases | null;
  databaseError: string;
  onDatabases: (view: Databases) => void;
  onDatabaseRefresh: () => void;
  onManageDatabaseInstances: () => void;
};

type ProjectsProps = Omit<WorkspaceProps, "project"> & {
  projects: Project[];
  selected: Project | null;
  workspaceRequest: number;
  onSelect: (id: string) => void;
  onImport: (project: Project) => void;
  onForget: (id: string) => void;
};

export function Projects({
  projects, selected, workspaceRequest, onSelect, onImport, onForget, ...workspace
}: ProjectsProps) {
  const { states, run } = useAction();
  const [importOpen, setImportOpen] = useState(false);
  const { enabled, front, onFront } = workspace;
  const lifecycleKey = `lifecycle.${selected?.id ?? ""}`;
  const running = projects.reduce((count, project) =>
    count + project.services.filter((service) => service.state === "running").length, 0);
  const showImport = importOpen || projects.length === 0;
  return (
    <>
      <p className="finding">{projects.length
        ? `${running} ${running === 1 ? "service" : "services"} running`
        : "Import a project to manage its services."}</p>
      {showImport ? <div className="project-import-panel">
        {projects.length > 0 && <button type="button" className="btn" onClick={() => setImportOpen(false)}>Back to projects</button>}
        <ProjectImport enabled={enabled} onImport={(project) => {
          onImport(project);
          setImportOpen(false);
        }} />
      </div> : <div className={selected ? "split picked" : "split"}>
        <section className="pane list-pane" aria-label="Project list">
          <button type="button" className="btn" onClick={() => setImportOpen(true)}>Import project</button>
            <ul className="slips">
              {projects.map((project) => {
                const state = projectState(project);
                return <li key={project.id}>
                  <button type="button" className="slip" aria-current={project.id === selected?.id ? "true" : undefined}
                    onClick={() => onSelect(project.id)}>
                    <span className="slip-name">{project.name}</span>
                    <span className={pill(state)}>{state === "empty" ? "No services" : state}</span>
                    <span className="slip-sub">
                      <span>{project.services.length} {project.services.length === 1 ? "service" : "services"}</span>
                      <span>{project.manager || (project.scopes.length > 1 ? "Multiple scopes" : "No manager")}</span>
                    </span>
                  </button>
                </li>;
              })}
            </ul>
        </section>
        <section className="pane detail-pane" aria-labelledby="detail-heading">
          <button type="button" className="btn back" onClick={() => onSelect("")}>All projects</button>
          {selected ? <Workspace key={`${selected.id}:${workspaceRequest}`} project={selected} onForget={onForget} {...workspace}
            lifecycle={states[lifecycleKey]}
            onLifecycle={(invoke) => run(lifecycleKey, async () => {
              try { workspace.onProject(await invoke(selected.id)); }
              finally { workspace.refreshProjects(); }
            })} /> : (
            <><h2 id="detail-heading">No project selected</h2><p className="empty">Choose a project to see its services.</p></>
          )}
        </section>
      </div>}
      {projects.length === 0 ? (
        <section className="block" aria-label="Manifest example">
          <h2>The manifest</h2>
          <p className="hint">Import can review an existing stackyard.toml or prepare one from the selected folder.</p>
          <pre className="output">{MANIFEST_EXAMPLE}</pre>
        </section>
      ) : null}
      <section className="block" aria-label="Apache">
        <h2>Apache</h2>
        {front ? (
          <>
            <p className="hint">Apache is {front.state}. HTTP <span className="mono">{front.httpPort}</span>, HTTPS{" "}
              <span className="mono">{front.httpsPort}</span>. {front.restartImpact}</p>
            {!front.resolvesLocalhost ? <p className="hint">This machine needs a hosts entry to resolve .localhost sites.</p> : null}
            {front.sites.length ? <button type="button" className="btn" disabled={!enabled || states.apache?.pending}
              onClick={() => void run("apache", async () => onFront(await api.restartFront()))}>Restart Apache</button> : null}
            {states.apache?.error ? <p role="alert" className="action-error">{states.apache.error}</p> : null}
          </>
        ) : <p className="hint">Apache status appears when the engine is reachable.</p>}
      </section>
    </>
  );
}

const MANIFEST_EXAMPLE = `schema = 1
name = "site"

[[service]]
id = "web"
runtime = "node"
command = ["node", "server.js"]
port = 0
ready_path = "/"

[site]
service = "web"
host = "site.localhost"`;

const tabs = ["Overview", "Dependencies", "Stack", "Databases", "Logs", "Site", "Configuration"] as const;
type Tab = typeof tabs[number];

function Workspace({ project, packages, front, enabled, visible, onFront, onProject, refreshProjects,
  activity, onActivity, lifecycle, onLifecycle, onForget, databases, databaseError, onDatabases, onDatabaseRefresh,
  onManageDatabaseInstances }: WorkspaceProps & {
  onForget: (id: string) => void;
  lifecycle?: { pending: boolean; error: string };
  onLifecycle: (invoke: (id: string) => Promise<Project>) => Promise<boolean>;
}) {
  const tabKey = `project-tab.${project.id}`;
  const [requestedTab, setTab] = useState<Tab>(() => tabs.find((item) => item === recalled(tabKey)) ?? "Overview");
  const hasPhp = project.scopes.some((scope) => scope.runtime === "php");
  const visibleTabs = hasPhp ? tabs : tabs.filter((item) => item !== "Stack");
  const tab = requestedTab === "Stack" && !hasPhp ? "Overview" : requestedTab;
  const tabRefs = useRef<Partial<Record<Tab, HTMLButtonElement | null>>>({});
  function select(next: Tab) {
    setTab(next);
    remember(tabKey, next);
  }
  function onTabKey(event: KeyboardEvent, index: number) {
    const next = event.key === "Home" ? visibleTabs[0]
      : event.key === "End" ? visibleTabs[visibleTabs.length - 1]
      : event.key === "ArrowRight" ? visibleTabs[(index + 1) % visibleTabs.length]
      : event.key === "ArrowLeft" ? visibleTabs[(index + visibleTabs.length - 1) % visibleTabs.length] : undefined;
    if (!next) return;
    event.preventDefault();
    select(next);
    tabRefs.current[next]?.focus();
  }
  return (
    <>
      <h2 id="detail-heading">{project.name}</h2>
      <p className="path mono">{project.root}</p>
      <div className="row lifecycle">
        {lifecycleActions(project).map(({ label, invoke }, index) => (
          <button key={label} type="button" className={index === 0 ? "btn primary" : "btn"}
            disabled={!enabled || lifecycle?.pending}
            onClick={() => void onLifecycle(invoke)}>
            {label}
          </button>
        ))}
        {lifecycle?.pending ? <span role="status" className="hint">Updating project…</span> : null}
      </div>
      {lifecycle?.error ? <p role="alert" className="action-error">{lifecycle.error}</p> : null}
      <div className="workspace-tabs" role="tablist" aria-label="Project workspace">
        {visibleTabs.map((item, index) => <button key={item} id={`tab-${item}`} type="button" role="tab" aria-selected={tab === item}
          aria-controls={`workspace-${item}`} tabIndex={tab === item ? 0 : -1}
          ref={(element) => { tabRefs.current[item] = element; }}
          onClick={() => select(item)} onKeyDown={(event) => onTabKey(event, index)}>{item}</button>)}
      </div>
      {visibleTabs.map((item) => (
        <div key={item} id={`workspace-${item}`} role="tabpanel" aria-labelledby={`tab-${item}`} hidden={tab !== item}>
          {tab === item && item === "Overview" ? <Overview project={project} packages={packages}
            enabled={enabled} refreshProjects={refreshProjects} /> : null}
          {tab === item && item === "Dependencies" ? <Dependencies project={project} packages={packages}
            enabled={enabled && visible} onProject={onProject} activity={activity} onActivity={onActivity} /> : null}
          {tab === item && item === "Stack" ? <PhpStack project={project} enabled={enabled && visible}
            activity={activity} onActivity={onActivity} refreshProjects={refreshProjects} /> : null}
          {tab === item && item === "Databases" ? <>
            {enabled && databaseError && <p className="action-error" role="alert">{databaseError}{" "}
              <button type="button" className="btn" onClick={onDatabaseRefresh}>Retry</button>
            </p>}
            <ProjectDatabases projectId={project.id} services={project.services} databases={databases} enabled={enabled && visible}
              onDatabases={onDatabases} onManageInstances={onManageDatabaseInstances} onRefresh={onDatabaseRefresh} />
          </> : null}
          {tab === item && item === "Logs" ? <Logs projectId={project.id} services={project.services} enabled={enabled && visible} /> : null}
          {tab === item && item === "Site" ? <Site projectId={project.id} front={front} enabled={enabled} onFront={onFront} /> : null}
          {tab === item && item === "Configuration" ? <ProjectConfiguration project={project} enabled={enabled}
            onProject={onProject} onForget={() => onForget(project.id)} /> : null}
        </div>
      ))}
    </>
  );
}

function Overview({ project, packages, enabled, refreshProjects }: Pick<WorkspaceProps, "project" | "packages" | "enabled" | "refreshProjects">) {
  const [serviceId, setServiceId] = useState("");
  const { states, run } = useAction();
  const service = project.services.find((item) => item.id === serviceId) ?? project.services[0];
  const roles = [...new Set(project.services.map((item) => item.runtime).filter(Boolean))];
  return (
    <>
      <div className="row">
        {["folder", "editor", "shell", "url"].map((action) => (
          <button key={action} type="button" className="btn" disabled={!enabled || states.open?.pending ||
            (action === "url" && (service?.endpoint?.protocol !== "http" || !service.endpoint.resolvedPort))}
            onClick={() => void run("open", () => api.openProject(project.id, action, service?.id ?? ""))}>
            Open {action === "url" ? "URL" : action}
          </button>
        ))}
      </div>
      {states.open?.error ? <p role="alert" className="action-error">{states.open.error}</p> : null}
      <div className="block">
        <h3>Services</h3>
        {project.services.length === 0 ? <p className="empty">This project has no services.</p> : null}
        <ul className="slips">
          {project.services.map((item) => (
            <li key={item.id}>
              <button type="button" className="slip" aria-current={item.id === service?.id ? "true" : undefined}
                onClick={() => setServiceId(item.id)}>
                <span className="slip-name">{item.id}</span><span className={pill(item.state)}>{item.state}</span>
                <span className="slip-sub">
                  <span>{item.runtime || "service"}</span>
                  <span className="mono">{item.port ? `127.0.0.1:${item.port}` : "No port"}</span>
                  {item.pid ? <span className="mono">PID {item.pid}</span> : null}
                </span>
              </button>
              {item.detail ? <p className="detail-line">{item.detail}</p> : null}
            </li>
          ))}
        </ul>
      </div>
      <div className="block">
        <h3>Runtime</h3>
        {roles.map((role) => {
          const choices = packages.filter((item) => item.name === role);
          const selected = project.selections.find((item) => item.role === role);
          return <div key={role}>
            <label className="runtime">{role}
              <select className="input" aria-label={`${role} runtime`} value={selected?.packageId ?? ""}
                disabled={!enabled || choices.length === 0 || states[role]?.pending}
                onChange={(event) => {
                  const id = event.target.value;
                  if (id) void run(role, async () => { await api.selectPackage(project.id, id); refreshProjects(); });
                }}>
                <option value="">{choices.length ? `Choose ${role}` : `No ${role} recorded`}</option>
                {choices.map((item) => <option key={item.id} value={item.id}>{item.version} · {item.source}</option>)}
              </select>
              {selected ? <span className="meta">Using {selected.version} ({selected.source})</span> : null}
            </label>
            {states[role]?.error ? <p role="alert" className="action-error">{states[role].error}</p> : null}
          </div>;
        })}
      </div>
    </>
  );
}

function Dependencies({ project, packages, enabled, onProject, activity, onActivity }: {
  project: Project; packages: Installed[]; enabled: boolean; onProject: (project: Project) => void;
  activity: ActivityController; onActivity: () => void;
}) {
  const [scopeId, setScopeId] = useState(project.scopes[0]?.id ?? "");
  const [directory, setDirectory] = useState("");
  const [packageName, setPackageName] = useState("");
  const { states, run } = useAction();
  const scope = project.scopes.find((item) => item.id === scopeId);
  const targetDirectory = scope ? "" : directory.trim();
  const loadOverview = useCallback(() => api.dependencyOverview(project.id, targetDirectory, scope?.id),
    [project.id, targetDirectory, scope?.id]);
  const overview = useResource(loadOverview, { enabled });
  const busy = activity.dependencyBusy(project.id);
  const task = activity.dependencyEntry(project.id);
  const running = task?.state === "running";
  const needsFullOutput = task && !running && task.message.startsWith("…") && task.output === undefined;
  const recoveringFrom = overview.error ? undefined : overview.value?.recovery_lockfile;
  useEffect(() => {
    if (enabled && task && needsFullOutput && !task.loadingOutput && !task.error) {
      void activity.loadOutput(task.id);
    }
  }, [activity, enabled, needsFullOutput, task]);
  useEffect(() => {
    if (task?.state === "succeeded" && !task.label.startsWith("deps list ")) overview.refresh();
  }, [task?.id, task?.state, task?.label, overview.refresh]);
  const actions = [
    ["install", "Install dependencies"], ["add", "Add package"], ["remove", "Remove package"],
    ["list", "List installed"],
  ];
  function startDependency(action: string) {
    return run("dependency", () => activity.startDependency({
      projectId: project.id, action, packageName: ["list", "install"].includes(action) ? "" : packageName.trim(),
      scope: targetDirectory, scopeId: scope?.id,
    }));
  }
  return (
    <section aria-label="Dependencies">
      <p className="hint">{scope?.managerDetail || project.managerDetail || "Choose a dependency scope or workspace directory."}</p>
      {project.scopes.length ? <div className="field">
        <label htmlFor="scope-choice">Dependency scope</label>
        <select id="scope-choice" className="input" disabled={busy} value={scope?.id ?? ""} onChange={(event) => setScopeId(event.target.value)}>
          <option value="">Workspace directory</option>
          {project.scopes.map((item) => <option key={item.id} value={item.id}>{item.id} · {item.manager || item.runtime}</option>)}
        </select>
      </div> : null}
      {!scope ? <div className="field">
        <label htmlFor="dep-scope">Workspace directory</label>
        <input id="dep-scope" className="input" disabled={busy} value={directory} onChange={(event) => setDirectory(event.target.value)}
          placeholder="Empty uses the project root" />
      </div> : null}
      {scope && [scope.runtime, ...(["pnpm", "uv", "composer"].includes(scope.manager) ? [scope.manager] : [])].map((role) => {
        const key = `select:${scope.id}:${role}`;
        const choices = packages.filter((item) => item.name === role);
        const selected = scope.selections.find((item) => item.role === role);
        return <div key={key} className="field">
          <label htmlFor={key}>{role} {role === scope.runtime ? "runtime" : "tool"}</label>
          <select id={key} className="input" value={selected?.packageId ?? ""} disabled={!enabled || busy || states[key]?.pending || !choices.length}
            onChange={(event) => {
              const id = event.target.value;
              if (id) void run(key, async () => onProject(await api.selectScopePackage(project.id, scope.id, id)));
            }}>
            <option value="">{choices.length ? `Choose ${role}` : `No ${role} recorded`}</option>
            {choices.map((item) => <option key={item.id} value={item.id}>{item.version} · {item.source}</option>)}
          </select>
          {selected && <p className="hint">{selected.origin === "scope" ? "Selected for this scope" : `Inherited from ${selected.origin === "global" ? "the global default" : "the project"}`}</p>}
          {states[key]?.error && <p role="alert" className="action-error">{states[key].error}</p>}
        </div>;
      })}
      <section className="block" aria-label="Install target">
        <h3>Install target</h3>
        {overview.loading && !overview.value && <p className="hint" role="status">Reading dependency declarations…</p>}
        {overview.error && <p className="action-error" role="alert">{overview.error}{" "}
          <button type="button" className="btn" disabled={!enabled || overview.loading} onClick={overview.refresh}>Retry</button>
        </p>}
        {overview.value && <>
          <p className="detail-line">{overview.value.manager}{overview.value.inputs.length > 0 && <> · {overview.value.inputs.join(", ")}</>}</p>
          <p className="path mono">{overview.value.directory}</p>
          {overview.value.packages.length ? <ul className="dependency-declarations" aria-label="Direct dependency declarations" tabIndex={0}>
            {overview.value.packages.map(({ name, requirement, group }) => <li key={`${group}:${name}`}>
              <span className="mono">{name}{requirement && ` ${requirement}`}</span> · {group}
            </li>)}
          </ul> : <p className="hint">No direct package declarations found.</p>}
          <p className="hint">{overview.value.note}</p>
        </>}
      </section>
      <div className="field">
        <label htmlFor="dep-package">Package</label>
        <input id="dep-package" className="input" disabled={busy} value={packageName} onChange={(event) => setPackageName(event.target.value)}
          placeholder="Required for add, remove, and update" />
      </div>
      <div className="row">
        {actions.map(([action, label]) => <button key={action} type="button" className="btn"
          disabled={!enabled || busy || states.dependency?.pending || (action === "install" && !overview.value) ||
            (!["list", "install"].includes(action) && !packageName.trim())}
          onClick={() => void startDependency(action)}>{label}</button>)}
        <button type="button" className="btn ghost" onClick={onActivity}>View activity</button>
      </div>
      <section className="block" aria-label="Dependency updates">
        <h3>Dependency updates</h3>
        <p className="hint">Enter a package above to update it with this scope’s package manager.</p>
        <button type="button" className="btn" disabled={!enabled || busy || states.dependency?.pending || !packageName.trim()}
          onClick={() => void startDependency("update")}>Update selected package</button>
      </section>
      {overview.value && <details key={overview.value.directory} className="block">
        <summary>Dependency recovery</summary>
        {recoveringFrom ? <>
          <p className="hint">Recover with <span className="mono">{recoveringFrom}</span> using {overview.value.manager}.</p>
          <p className="path mono">{overview.value.directory}</p>
          <p className="hint">The manager may replace installed packages and run project scripts. Previous script effects can persist.</p>
          <button type="button" className="btn" disabled={!enabled || busy || states.dependency?.pending}
            onClick={() => void run("dependency", () => activity.startDependency({
              projectId: project.id, action: "recover", packageName: "", scope: targetDirectory, scopeId: scope?.id,
            }))}>Recover from lockfile</button>
        </> : <p className="hint">{overview.value.manager === "pip"
          ? "Use Install dependencies to reapply requirements.txt. pip may resolve new versions from those requirements."
          : "Restore the selected manager’s lockfile to recover dependencies."}</p>}
      </details>}
      {busy && !task && <p role="status" className="hint">Starting dependency operation…</p>}
      {running && activity.error && <p className="action-error" role="alert">Could not refresh activity.{" "}
        <button type="button" className="btn" onClick={activity.refresh}>Refresh status</button>
      </p>}
      {task && <section className="block" aria-label="Dependency result">
        <h3>Dependency result</h3>
        <p className="detail-line" role="status">{task.label} · {task.cancelling ? "cancelling" : task.state}</p>
        {task.loadingOutput ? <p className="hint" role="status">Loading full output…</p> :
          <pre className="output">{task.output ?? (task.message || "No output returned.")}</pre>}
        {task.error && <p role="alert" className="action-error">{task.error}</p>}
        {running && <button className="btn" disabled={!enabled || task.cancelling} onClick={() => void activity.cancel(task.id)}>Cancel task</button>}
        {needsFullOutput && task.error && <button className="btn" disabled={!enabled} onClick={() => void activity.loadOutput(task.id)}>Retry output</button>}
      </section>}
      {states.dependency?.error && task?.state !== "request failed" &&
        <p role="alert" className="action-error">{states.dependency.error}</p>}
    </section>
  );
}

function Site({ projectId, front, enabled, onFront }: { projectId: string; front: Front | null; enabled: boolean; onFront: WorkspaceProps["onFront"] }) {
  const site = front?.sites.find((item) => item.projectId === projectId);
  const { states, run } = useAction();
  if (!front) return <p className="empty">Site controls appear when Apache status is available.</p>;
  return (
    <section aria-label="Site">
      {site ? (
        <>
          <p className="hint"><span className="mono">{site.host}</span> · {site.mode} · {site.upstream}</p>
          <p className="path mono">{site.httpsUrl}</p>
          <div className="row">
            <button type="button" className="btn" disabled={!enabled || states.site?.pending}
              onClick={() => void run("site", () => api.openSite(site.httpsUrl))}>Open site</button>
            <button type="button" className="btn" disabled={!enabled || states.site?.pending}
              onClick={() => void run("site", async () => onFront(await api.unpublish(projectId)))}>Unpublish</button>
          </div>
        </>
      ) : (
        <>
          <p className="hint">Publish uses the [site] table in stackyard.toml.</p>
          <button type="button" className="btn" disabled={!enabled || states.site?.pending}
            onClick={() => void run("site", async () => onFront(await api.publish(projectId)))}>Publish</button>
        </>
      )}
      {states.site?.error ? <p role="alert" className="action-error">{states.site.error}</p> : null}
    </section>
  );
}
