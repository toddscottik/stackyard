import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type Ref } from "react";
import { api, type Databases, type Front, type Installed, type Project } from "../api";
import { recalled, remember } from "../preferences";
import { useAction } from "../useAction";
import { useResource } from "../useResource";
import type { ActivityController } from "./Activity";
import { Logs } from "./Logs";
import { PhpStack } from "./PhpStack";
import { ProjectConfiguration, ProjectImport } from "./ProjectConfiguration";
import { ProjectDatabases } from "./ProjectDatabases";
import { DatabaseTransfers } from "./DatabaseTransfers";
import "./project-configuration.css";
import "./projects.css";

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
  loading: boolean;
  selected: Project | null;
  workspaceRequest: number;
  onSelect: (id: string) => void;
  onImport: (project: Project) => void;
  onForget: (id: string) => void;
};

export function Projects({
  projects, loading, selected, workspaceRequest, onSelect, onImport, onForget, ...workspace
}: ProjectsProps) {
  const { states, run } = useAction();
  const [importOpen, setImportOpen] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const focusOnNavigation = useRef(false);
  const { enabled } = workspace;
  const lifecycleKey = `lifecycle.${selected?.id ?? ""}`;
  const showImport = importOpen || (!loading && projects.length === 0);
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
      {loading ? null : showImport ? <div className="project-import-panel">
        <header className="projects-toolbar">
          <h2 ref={heading} tabIndex={-1}>Import project</h2>
          {projects.length > 0 && <button type="button" className="btn" onClick={() => {
            focusOnNavigation.current = true;
            setImportOpen(false);
          }}>{selected ? "Back to workspace" : "Back to projects"}</button>}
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
              if (event.target.value) onSelect(event.target.value);
            }}>
              <option value="" disabled>Switch project</option>
              {projects.filter((item) => item.id !== selected.id).map((item) => (
                <option key={item.id} value={item.id}>{item.name}</option>
              ))}
            </select>}
          </div>
          <button type="button" className="btn" onClick={openImport}>Import project</button>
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
          <button type="button" className="btn primary" onClick={openImport}>Import project</button>
        </header>
        <table className="project-table project-directory" aria-label="Local projects">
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
        </table>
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

function Workspace({ project, heading, packages, front, enabled, visible, onFront, onProject, refreshProjects,
  activity, onActivity, lifecycle, onLifecycle, onForget, databases, databaseError, onDatabases, onDatabaseRefresh,
  onManageDatabaseInstances }: WorkspaceProps & {
  heading: Ref<HTMLHeadingElement>;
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
  const state = projectState(project);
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
          {lifecycleActions(project).map(({ label, invoke }, index) => (
            <button key={label} type="button" className={index === 0 ? "btn primary" : "btn"}
              disabled={!enabled || lifecycle?.pending}
              onClick={() => void onLifecycle(invoke)}>
              {label}
            </button>
          ))}
          {lifecycle?.pending ? <span role="status" className="hint">Updating project…</span> : null}
        </div>
      </header>
      {lifecycle?.error ? <p role="alert" className="action-error">{lifecycle.error}</p> : null}
      <div className="workspace-tabs" role="tablist" aria-label="Project workspace">
        {visibleTabs.map((item, index) => <button key={item} id={`tab-${item}`} type="button" role="tab" aria-selected={tab === item}
          aria-controls={`workspace-${item}`} tabIndex={tab === item ? 0 : -1}
          ref={(element) => { tabRefs.current[item] = element; }}
          onClick={() => select(item)} onKeyDown={(event) => onTabKey(event, index)}>{item}</button>)}
      </div>
      {visibleTabs.map((item) => (
        <div key={item} className="project-tabpanel" id={`workspace-${item}`} role="tabpanel" aria-labelledby={`tab-${item}`} hidden={tab !== item}>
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
            <DatabaseTransfers projectId={project.id} databases={databases} enabled={enabled && visible}
              activity={activity} onActivity={onActivity} />
            <ProjectDatabases projectId={project.id} services={project.services} databases={databases} enabled={enabled && visible}
              onDatabases={onDatabases} onManageInstances={onManageDatabaseInstances} onRefresh={onDatabaseRefresh} />
          </> : null}
          {tab === item && item === "Logs" ? <Logs projectId={project.id} services={project.services} enabled={enabled && visible} /> : null}
          {tab === item && item === "Site" ? <Site projectId={project.id} front={front} enabled={enabled} onFront={onFront} /> : null}
          {tab === item && item === "Configuration" ? <ProjectConfiguration project={project} enabled={enabled}
            onProject={onProject} onForget={() => onForget(project.id)} /> : null}
        </div>
      ))}
    </section>
  );
}

function Overview({ project, packages, enabled, refreshProjects }: Pick<WorkspaceProps, "project" | "packages" | "enabled" | "refreshProjects">) {
  const { states, run } = useAction();
  const roles = [...new Set(project.services.map((item) => item.runtime).filter(Boolean))];
  const running = project.services.filter((service) => service.state === "running").length;
  function open(action: string, serviceId = "") {
    void run("open", () => api.openProject(project.id, action, serviceId));
  }
  return (
    <div className={roles.length ? "project-overview with-runtimes" : "project-overview"}>
      <section className="project-panel" aria-labelledby="project-services-heading">
        <header className="project-panel-heading">
          <div>
            <h3 id="project-services-heading">Services</h3>
            {project.services.length > 0 && <p className="hint">{running} of {project.services.length} running</p>}
          </div>
          <div className="project-navigation">
            {["folder", "editor", "shell"].map((action) => (
              <button key={action} type="button" className="btn" disabled={!enabled || states.open?.pending}
                onClick={() => open(action)}>Open {action}</button>
            ))}
          </div>
        </header>
        {states.open?.error && <p role="alert" className="action-error">{states.open.error}</p>}
        {project.services.length === 0 ? <p className="empty">This project has no services.</p> :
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
                    disabled={!enabled || states.open?.pending} onClick={() => open("url", service.id)}>{address}</button> : (address || "—")}</td>
                <td><span className={pill(service.state)}>{service.state}</span>
                  {service.pid != null && <span className="project-table-note mono">PID {service.pid}</span>}
                </td>
              </tr>;
            })}</tbody>
          </table>}
      </section>
      {roles.length > 0 && <section className="project-panel" aria-labelledby="project-runtime-heading">
        <h3 id="project-runtime-heading">Runtimes</h3>
        <div className="project-runtime-options">{roles.map((role) => {
          const choices = packages.filter((item) => item.name === role);
          const selected = project.selections.find((item) => item.role === role);
          return <div key={role}>
            <label className="field">{role}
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
        })}</div>
      </section>}
    </div>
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

function Site({ projectId, front, enabled, onFront }: { projectId: string; front: Front | null; enabled: boolean; onFront: WorkspaceProps["onFront"] }) {
  const site = front?.sites.find((item) => item.projectId === projectId);
  const { states, run } = useAction();
  if (!front) return <p className="empty">Site controls appear when Apache status is available.</p>;
  return (
    <div className="project-panel-grid">
      <section className="project-panel" aria-label="Site">
        <h3>Project site</h3>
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
      <section className="project-panel" aria-label="Apache">
        <h3>Apache</h3>
        <p className="hint">Apache is {front.state}. HTTP <span className="mono">{front.httpPort}</span>, HTTPS{" "}
          <span className="mono">{front.httpsPort}</span>. {front.restartImpact}</p>
        {!front.resolvesLocalhost && <p className="hint">This machine needs a hosts entry to resolve .localhost sites.</p>}
        {front.sites.length > 0 && <button type="button" className="btn" disabled={!enabled || states.apache?.pending}
          onClick={() => void run("apache", async () => onFront(await api.restartFront()))}>Restart Apache</button>}
        {states.apache?.error && <p role="alert" className="action-error">{states.apache.error}</p>}
      </section>
    </div>
  );
}
