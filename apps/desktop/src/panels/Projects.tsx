import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type Ref } from "react";
import { api, type Databases, type Front, type Installed, type Project } from "../api";
import { recalled, remember } from "../preferences";
import { useAction } from "../useAction";
import { useResource } from "../useResource";
import { ConfirmAction } from "../ConfirmAction";
import type { ActivityController } from "./Activity";
import { Logs } from "./Logs";
import { PhpStack } from "./PhpStack";
import { ProjectConfiguration, ProjectImport } from "./ProjectConfiguration";
import { ProjectDatabases } from "./ProjectDatabases";
import { ProjectSite } from "./ProjectSite";
import { DatabaseTransfers } from "./DatabaseTransfers";
import "./project-configuration.css";
import "./projects.css";

function projectState(project: Project) {
  const states = project.services.map((service) => service.state);
  for (const state of ["starting", "stopping", "orphaned", "invalid", "failed", "crashed", "running"]) {
    if (states.includes(state)) return state;
  }
  return project.services.length === 0 ? "empty" : "stopped";
}

function pill(state: string) {
  if (state === "running") return "pill pos";
  if (state === "starting") return "pill warn";
  if (["orphaned", "failed", "crashed", "invalid"].includes(state)) return "pill neg";
  return "pill";
}

function lifecycleActions(project: Project) {
  const states = project.services.map((service) => service.state);
  if (states.includes("starting")) return [{ label: "Cancel start", invoke: api.cancelStart }];
  if (states.includes("orphaned")) return [{ label: "Stop", invoke: api.stopProject, confirm: "Stackyard will stop the recorded processes it can still verify." }];
  if (states.includes("stopping")) return [];
  if (states.includes("running")) {
    return [{ label: "Stop", invoke: api.stopProject }, { label: "Restart", invoke: api.restartProject,
      confirm: "All running services in this project will stop and start again. Active requests may be interrupted." }];
  }
  if (states.length && !states.includes("invalid")) return [{ label: "Start", invoke: api.startProject }];
  return [];
}

type WorkspaceProps = {
  project: Project;
  engineId: number | null;
  packages: Installed[];
  packagesReady: boolean;
  front: Front | null;
  frontError: string;
  refreshFront: () => void;
  enabled: boolean;
  visible: boolean;
  onProject: (project: Project) => void;
  onFront: (front: Front) => void;
  refreshProjects: () => void;
  activity: ActivityController;
  onActivity: () => void;
  databases: Databases | null;
  databaseError: string;
  databaseLoading: boolean;
  onDatabases: (view: Databases) => void;
  onDatabaseRefresh: () => void;
  onManageDatabaseInstances: () => void;
  onManageComponents: () => void;
  showPostgresSetup: boolean;
  onWebSettings: () => void;
};

type ProjectsProps = Omit<WorkspaceProps, "project"> & {
  projects: Project[];
  available: boolean;
  selected: Project | null;
  workspaceRequest: number;
  onSelect: (id: string) => void;
  onImport: (project: Project) => void;
  onForget: (id: string) => void;
  onCreateProject: () => void;
};

export function Projects({
  projects, available, selected, workspaceRequest, onSelect, onImport, onForget, onCreateProject, ...workspace
}: ProjectsProps) {
  const { states, run } = useAction();
  const [importOpen, setImportOpen] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const focusOnNavigation = useRef(false);
  const { enabled } = workspace;
  const lifecycleKey = `lifecycle.${selected?.id ?? ""}`;
  const showImport = importOpen;
  const view = showImport ? "import" : `projects:${selected?.id ?? ""}`;

  useEffect(() => {
    if (focusOnNavigation.current && heading.current) {
      heading.current.focus();
      focusOnNavigation.current = false;
    }
  }, [view]);

  function navigate(id: string) {
    focusOnNavigation.current = true;
    onSelect(id);
  }

  function openImport() {
    focusOnNavigation.current = true;
    setImportOpen(true);
  }

  return (
    <div className="projects-screen">
      {!available ? null : showImport ? <div className="project-import-panel">
        <header className="projects-toolbar">
          <h2 ref={heading} tabIndex={-1}>Import project</h2>
          <button type="button" className="btn" onClick={() => {
            focusOnNavigation.current = true;
            setImportOpen(false);
          }}>{selected ? "Back to workspace" : "Back to projects"}</button>
        </header>
        <ProjectImport enabled={enabled} onImport={(project) => {
          focusOnNavigation.current = true;
          onImport(project);
          setImportOpen(false);
        }} />
        {projects.length === 0 && <details className="project-manifest-example">
          <summary>Example manifest</summary>
          <pre className="output">{MANIFEST_EXAMPLE}</pre>
        </details>}
      </div> : selected ? <>
        <div className="projects-toolbar">
          <div className="project-navigation">
            <button type="button" className="btn ghost" onClick={() => navigate("")}>All projects</button>
            {projects.length > 1 && <select className="input project-switcher" aria-label="Switch project" value="" onChange={(event) => {
              if (event.target.value) navigate(event.target.value);
            }}>
              <option value="" disabled>Switch project</option>
              {projects.filter((item) => item.id !== selected.id).map((item) => (
                <option key={item.id} value={item.id}>{item.name}</option>
              ))}
            </select>}
          </div>
          <button type="button" className="btn" disabled={!enabled} onClick={openImport}>Import project</button>
        </div>
        <Workspace key={`${selected.id}:${workspaceRequest}`} project={selected} heading={heading} onForget={onForget} {...workspace}
          lifecycle={states[lifecycleKey]}
          onLifecycle={(invoke) => run(lifecycleKey, async () => {
            try { workspace.onProject(await invoke(selected.id)); }
            finally { workspace.refreshProjects(); }
          })} />
      </> : <section aria-labelledby="project-directory-heading">
        <header className="projects-toolbar">
          <h2 id="project-directory-heading" ref={heading} tabIndex={-1}>All projects</h2>
          {projects.length > 0 && <button type="button" className="btn primary" disabled={!enabled} onClick={openImport}>Import project</button>}
        </header>
        {projects.length === 0 ? <div className="project-panel">
          <h3>No projects yet</h3>
          <p className="hint">Import an existing folder or create a starter project.</p>
          <div className="project-navigation">
            <button type="button" className="btn primary" disabled={!enabled} onClick={openImport}>Import project</button>
            <button type="button" className="btn" onClick={onCreateProject}>Create project</button>
          </div>
        </div> : <table className="project-table project-directory" aria-label="Local projects">
          <thead><tr><th scope="col">Project</th><th scope="col">Services</th><th scope="col">Status</th></tr></thead>
          <tbody>{projects.map((project) => {
            const state = projectState(project);
            return <tr key={project.id}>
              <td>
                <button type="button" className="project-name-button" onClick={() => navigate(project.id)}>{project.name}</button>
                <span className="project-table-note mono">{project.root}</span>
              </td>
              <td><span className="mono">{project.services.length}</span>
                {project.manager && <span className="project-table-note">{project.manager}</span>}
              </td>
              <td><span className={pill(state)}>{state === "empty" ? "No services" : state}</span></td>
            </tr>;
          })}</tbody>
        </table>}
      </section>}
    </div>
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

function Workspace({ project, heading, engineId, packages, packagesReady, front, frontError, refreshFront, enabled, visible, onFront, onProject, refreshProjects,
  activity, onActivity, lifecycle, onLifecycle, onForget, databases, databaseError, databaseLoading, onDatabases, onDatabaseRefresh,
  onManageDatabaseInstances, onManageComponents, showPostgresSetup, onWebSettings }: WorkspaceProps & {
  heading: Ref<HTMLHeadingElement>;
  onForget: (id: string) => void;
  lifecycle?: { pending: boolean; error: string };
  onLifecycle: (invoke: (id: string) => Promise<Project>) => Promise<boolean>;
}) {
  const tabKey = `project-tab.${project.id}`;
  const [requestedTab, setTab] = useState<Tab>(() => tabs.find((item) => item === recalled(tabKey)) ?? "Overview");
  const [configurationOpened, setConfigurationOpened] = useState(requestedTab === "Configuration");
  const hasPhp = project.scopes.some((scope) => scope.runtime === "php");
  const visibleTabs = hasPhp ? tabs : tabs.filter((item) => item !== "Stack");
  const tab = requestedTab === "Stack" && !hasPhp ? "Overview" : requestedTab;
  const tabRefs = useRef<Partial<Record<Tab, HTMLButtonElement | null>>>({});
  const state = projectState(project);
  const missingRuntime = lifecycle?.error.includes("runtime_missing");
  function select(next: Tab) {
    setTab(next);
    if (next === "Configuration") setConfigurationOpened(true);
    remember(tabKey, next);
    tabRefs.current[next]?.focus();
  }
  function onTabKey(event: KeyboardEvent, index: number) {
    const next = event.key === "Home" ? visibleTabs[0]
      : event.key === "End" ? visibleTabs[visibleTabs.length - 1]
      : event.key === "ArrowRight" ? visibleTabs[(index + 1) % visibleTabs.length]
      : event.key === "ArrowLeft" ? visibleTabs[(index + visibleTabs.length - 1) % visibleTabs.length] : undefined;
    if (!next) return;
    event.preventDefault();
    select(next);
  }
  return (
    <section className="project-workspace" aria-labelledby="detail-heading">
      <header className="project-workspace-heading">
        <div>
          <div className="project-title">
            <h2 id="detail-heading" ref={heading} tabIndex={-1}>{project.name}</h2>
            <span className={pill(state)}>{state === "empty" ? "No services" : state}</span>
          </div>
          <p className="path mono">{project.root}</p>
        </div>
        <div className="project-lifecycle">
          {lifecycleActions(project).map(({ label, invoke, confirm }, index) => confirm ? (
            <ConfirmAction key={label} label={label} confirmLabel={label + " " + project.name} consequence={confirm}
              disabled={!enabled || lifecycle?.pending} onConfirm={() => void onLifecycle(invoke)} />
          ) : (
            <button key={label} type="button" className={index === 0 ? "btn primary" : "btn"}
              disabled={!enabled || lifecycle?.pending}
              onClick={() => void onLifecycle(invoke)}>
              {label}
            </button>
          ))}
          {lifecycle?.pending ? <span role="status" className="hint">Updating project…</span> : null}
        </div>
      </header>
      {lifecycle?.error ? <div className="notice" role="alert">
        <span>Could not update {project.name}. {lifecycle.error}</span>
        <button type="button" className="btn" onClick={() => select(missingRuntime ? "Dependencies" : "Logs")}>
          {missingRuntime ? "Choose runtime" : "View logs"}
        </button>
      </div> : null}
      {state === "invalid" && <div className="notice">
        <span>Fix this project’s manifest before starting its services.</span>
        <button type="button" className="btn" onClick={() => select("Configuration")}>Open configuration</button>
      </div>}
      <div className="workspace-tabs" role="tablist" aria-label="Project workspace">
        {visibleTabs.map((item, index) => <button key={item} id={`tab-${item}`} type="button" role="tab" aria-selected={tab === item}
          aria-controls={`workspace-${item}`} tabIndex={tab === item ? 0 : -1}
          ref={(element) => { tabRefs.current[item] = element; }}
          onClick={() => select(item)} onKeyDown={(event) => onTabKey(event, index)}>{item}</button>)}
      </div>
      {visibleTabs.map((item) => (
        <div key={item} className="project-tabpanel" id={`workspace-${item}`} role="tabpanel" tabIndex={0} aria-labelledby={`tab-${item}`} hidden={tab !== item}>
          {tab === item && item === "Overview" ? <Overview project={project} packages={packages} packagesReady={packagesReady}
            enabled={enabled} refreshProjects={refreshProjects} onManageComponents={onManageComponents} onSite={() => select("Site")} /> : null}
          {tab === item && item === "Dependencies" ? <Dependencies project={project} packages={packages} packagesReady={packagesReady}
            enabled={enabled && visible} onProject={onProject} activity={activity} onActivity={onActivity} onManageComponents={onManageComponents} /> : null}
          {tab === item && item === "Stack" ? <PhpStack project={project} enabled={enabled && visible}
            activity={activity} onActivity={onActivity} refreshProjects={refreshProjects} onDependencies={() => select("Dependencies")} /> : null}
          {tab === item && item === "Databases" ? <>
            {enabled && databaseError ? <div className="notice" role="alert"><span>Could not load database connections. {databaseError}</span>
              <button type="button" className="btn" disabled={databaseLoading} onClick={onDatabaseRefresh}>Retry database connections</button>
            </div> : !databases && enabled ? <p className="hint" role="status">Loading database connections for {project.name}…</p> : null}
            {databases && <>
            <DatabaseTransfers projectId={project.id} databases={databases} enabled={enabled && visible}
              activity={activity} onActivity={onActivity} />
            <ProjectDatabases projectId={project.id} services={project.services} databases={databases} enabled={enabled && visible}
              onDatabases={onDatabases} onManageInstances={onManageDatabaseInstances} onRefresh={onDatabaseRefresh}
              showPostgresSetup={showPostgresSetup} onManageComponents={onManageComponents} />
            </>}
          </> : null}
          {tab === item && item === "Logs" ? <Logs projectId={project.id} services={project.services} enabled={enabled && visible} /> : null}
          {tab === item && item === "Site" ? <ProjectSite projectId={project.id} services={project.services}
            front={front} frontError={frontError} refreshFront={refreshFront} enabled={enabled && visible}
            onFront={onFront} onWebSettings={onWebSettings} /> : null}
          {item === "Configuration" && configurationOpened ? <ProjectConfiguration project={project} engineId={engineId} enabled={enabled}
            published={front?.sites.some((site) => site.projectId === project.id) ?? false}
            operationActive={activity.dependencyBusy(project.id) || activity.databaseTransferPending(project.id)
              || activity.databaseTransferEntry(project.id)?.state === "running"}
            onActivity={onActivity} onSite={() => select("Site")} onProject={onProject} onForget={() => onForget(project.id)} /> : null}
        </div>
      ))}
    </section>
  );
}

function Overview({ project, packages, packagesReady, enabled, refreshProjects, onManageComponents, onSite }:
  Pick<WorkspaceProps, "project" | "packages" | "packagesReady" | "enabled" | "refreshProjects" | "onManageComponents"> & { onSite: () => void }) {
  const { states, run } = useAction();
  const roles = [...new Set(project.services.map((item) => item.runtime).filter(Boolean))];
  const running = project.services.filter((service) => service.state === "running").length;
  const scopeKey = `project-action-scope.${project.id}`;
  const [scopeId, setScopeId] = useState(() => recalled(scopeKey) ?? project.scopes[0]?.id ?? "");
  const scope = project.scopes.find((item) => item.id === scopeId);
  const runtime = scope?.selections.find((item) => item.role === scope.runtime);
  const busy = !enabled || states.open?.pending;
  const actions = [["folder", "Open folder"], ["editor", "Open editor"], ["terminal", "Open terminal"]] as const;
  return (
    <div className={roles.length ? "project-overview with-runtimes" : "project-overview"}>
      <section className="project-panel" aria-labelledby="project-services-heading">
        <header className="project-panel-heading">
          <div>
            <h3 id="project-services-heading">Services</h3>
            {project.services.length > 0 && <p className="hint">{running} of {project.services.length} running</p>}
          </div>
        </header>
        {project.services.length === 0 ? <p className="empty">This project has no services. <button type="button" className="btn ghost" onClick={onSite}>Open Site</button> to publish static files.</p> :
          <table className="project-table project-services" aria-labelledby="project-services-heading">
            <thead><tr><th scope="col">Service</th><th scope="col">Loopback address</th><th scope="col">Status</th></tr></thead>
            <tbody>{project.services.map((service) => {
              const port = service.endpoint?.resolvedPort ?? service.port;
              const address = port ? `127.0.0.1:${port}` : "";
              return <tr key={service.id}>
                <th scope="row">
                  <strong>{service.id}</strong>
                  {service.runtime && <span className="project-table-note">{service.runtime}</span>}
                  {service.detail && <p className="detail-line project-service-detail">{service.detail}</p>}
                </th>
                <td className="mono">{service.endpoint?.protocol === "http" && service.endpoint.resolvedPort ?
                  <button type="button" className="project-endpoint" aria-label={`Open URL for ${service.id} at ${address}`}
                    disabled={busy} onClick={() => void run("open", () => api.openProject(project.id, "url", service.id))}>{address}</button> : (address || "—")}</td>
                <td><span className={pill(service.state)}>{service.state}</span>
                  {service.pid != null && <span className="project-table-note mono">PID {service.pid}</span>}
                </td>
              </tr>;
            })}</tbody>
          </table>}
        <div className="project-actions" aria-label="Desktop actions" role="group">
          {project.scopes.length > 0 && <label className="field">
            Action scope
            <select className="input" value={scope?.id ?? ""} disabled={states.open?.pending}
              onChange={(event) => {
                setScopeId(event.target.value);
                remember(scopeKey, event.target.value);
              }}>
              <option value="">Project root</option>
              {project.scopes.map((item) => <option key={item.id} value={item.id}>{item.id} · {item.runtime}</option>)}
            </select>
          </label>}
          <div className="project-navigation">
            {actions.map(([action, label]) => <button key={action} type="button" className="btn" disabled={busy || (action === "terminal" && !!scope && !runtime)}
              onClick={() => void run("open", () => api.openProject(project.id, action, "", scope?.id))}>{label}</button>)}
          </div>
          {scope && <p className="hint"><span className="mono">{scope.directory}</span>
            {runtime ? ` · ${runtime.role} ${runtime.version}` : " · Select a runtime or choose Project root to open a terminal."}</p>}
        </div>
        {states.open?.error && <p role="alert" className="action-error">{states.open.error}</p>}
      </section>
      {roles.length > 0 && <section className="project-panel" aria-labelledby="project-runtime-heading">
        <h3 id="project-runtime-heading">Project runtime defaults</h3>
        {packagesReady && roles.some((role) => !packages.some((item) => item.name === role)) && <p className="hint">
          Record missing runtimes in <button type="button" className="btn ghost" onClick={onManageComponents}>Components</button>.
        </p>}
        <div className="project-runtime-options">{roles.map((role) => {
          const choices = packages.filter((item) => item.name === role);
          const selected = project.selections.find((item) => item.role === role);
          return <div key={role}>
            <label className="field">{role}
              <select className="input" aria-label={`${role} runtime`} value={selected?.packageId ?? ""}
                disabled={!enabled || !packagesReady || choices.length === 0 || states[role]?.pending}
                onChange={(event) => {
                  const id = event.target.value;
                  if (id) void run(role, async () => { await api.selectPackage(project.id, id); refreshProjects(); });
                }}>
                <option value="">{!packagesReady ? "Inventory unavailable" : choices.length ? `Choose ${role}` : `No ${role} recorded`}</option>
                {choices.map((item) => <option key={item.id} value={item.id}>{item.version} · {item.source}</option>)}
              </select>
              {selected ? <span className="meta">Using {selected.version} ({selected.source})</span> : null}
            </label>
            {states[role]?.error ? <p role="alert" className="action-error">{states[role].error}</p> : null}
          </div>;
        })}</div>
      </section>}
    </div>
  );
}

function Dependencies({ project, packages, packagesReady, enabled, onProject, activity, onActivity, onManageComponents }: {
  project: Project; packages: Installed[]; packagesReady: boolean; enabled: boolean; onProject: (project: Project) => void;
  activity: ActivityController; onActivity: () => void; onManageComponents: () => void;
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
  const actionDisabled = !activity.ready || !enabled || busy || !overview.value || !!overview.error || states.dependency?.pending;
  useEffect(() => {
    if (enabled && task && needsFullOutput && !task.loadingOutput && !task.error) {
      void activity.loadOutput(task.id);
    }
  }, [activity, enabled, needsFullOutput, task]);
  useEffect(() => {
    if (task && task.state !== "running" && !task.label.startsWith("deps list ")) overview.refresh();
  }, [task?.id, task?.state, task?.label, overview.refresh]);
  const actions = [
    ["install", "Install dependencies"], ["add", "Add package"], ["remove", "Remove package"],
    ["update", "Update selected package"], ["list", "List installed"],
  ];
  function startDependency(action: string) {
    return run("dependency", () => activity.startDependency({
      projectId: project.id, action, packageName: ["list", "install"].includes(action) ? "" : packageName.trim(),
      scope: targetDirectory, scopeId: scope?.id,
    }));
  }
  return (
    <section aria-label="Dependencies">
      <div className="project-panel-grid">
        <section className="project-panel dependency-controls" aria-labelledby="dependency-controls-heading">
          <h3 id="dependency-controls-heading">Scope and tools</h3>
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
              <select id={key} className="input" value={selected?.packageId ?? ""} disabled={!enabled || !packagesReady || busy || states[key]?.pending || !choices.length}
                onChange={(event) => {
                  const id = event.target.value;
                  if (id) void run(key, async () => onProject(await api.selectScopePackage(project.id, scope.id, id)));
                }}>
                <option value="">{!packagesReady ? "Inventory unavailable" : choices.length ? `Choose ${role}` : `No ${role} recorded`}</option>
                {choices.map((item) => <option key={item.id} value={item.id}>{item.version} · {item.source}</option>)}
              </select>
              {selected && <p className="hint">{selected.origin === "scope" ? "Selected for this scope" : `Inherited from ${selected.origin === "global" ? "the global default" : "the project"}`}</p>}
              {packagesReady && !choices.length && <p className="hint">Record {role} in <button type="button" className="btn ghost" onClick={onManageComponents}>Components</button>.</p>}
              {states[key]?.error && <p role="alert" className="action-error">{states[key].error}</p>}
            </div>;
          })}
        </section>
        <section className="project-panel" aria-label="Install target">
          <h3>Install target</h3>
          {overview.loading && !overview.value && <p className="hint" role="status">Reading dependency declarations…</p>}
          {overview.error && <p className="action-error" role="alert">{overview.error}{" "}
            <button type="button" className="btn" disabled={!enabled || overview.loading} onClick={overview.refresh}>Retry</button>
          </p>}
          {!enabled && !overview.value && <p className="hint">Dependency declarations appear when the engine is reachable.</p>}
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
      </div>
      <section className="project-panel dependency-actions" aria-labelledby="dependency-actions-heading">
        <h3 id="dependency-actions-heading">Package actions</h3>
        <p className="hint">Your package manager may need network access to fetch dependencies missing from its cache.</p>
        <div className="field">
          <label htmlFor="dep-package">Package</label>
          <input id="dep-package" className="input" disabled={busy} value={packageName} onChange={(event) => setPackageName(event.target.value)}
            placeholder="Required for add, remove, and update" />
        </div>
        <div className="row">
          {actions.map(([action, label]) => {
            const disabled = actionDisabled || (!["list", "install"].includes(action) && !packageName.trim());
            return action === "remove" ? <ConfirmAction key={JSON.stringify([action, scope?.id, targetDirectory, packageName])}
              label={label} confirmLabel="Confirm package removal" disabled={disabled}
              consequence={`${overview.value?.manager || "The package manager"} will remove ${packageName.trim()} from ${overview.value?.directory || "the selected scope"}. This can change dependency files and run package scripts.`}
              onConfirm={() => void startDependency(action)} /> :
              <button key={action} type="button" className="btn" disabled={disabled} onClick={() => void startDependency(action)}>{label}</button>;
          })}
          <button type="button" className="btn ghost" onClick={onActivity}>View activity</button>
        </div>
        {overview.value && <details key={overview.value.directory} className="block">
          <summary>Dependency recovery</summary>
          {recoveringFrom ? <>
            <p className="hint">Recover with <span className="mono">{recoveringFrom}</span> using {overview.value.manager}.</p>
            <p className="path mono">{overview.value.directory}</p>
            <ConfirmAction label="Recover from lockfile" confirmLabel="Confirm dependency recovery" disabled={actionDisabled}
              consequence="Recovery can replace installed packages and run project scripts. Previous script effects can persist."
              onConfirm={() => void run("dependency", () => activity.startDependency({
                projectId: project.id, action: "recover", packageName: "", scope: targetDirectory, scopeId: scope?.id,
              }))} />
          </> : <p className="hint">{overview.value.manager === "pip"
            ? "Use Install dependencies to reapply requirements.txt. pip may resolve new versions from those requirements."
            : "Restore the selected manager’s lockfile to recover dependencies."}</p>}
        </details>}
      </section>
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
