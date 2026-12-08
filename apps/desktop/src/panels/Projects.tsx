import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode, type Ref } from "react";
import { api, type Databases, type Front, type Installed, type Project } from "../api";
import { recalled, remember } from "../preferences";
import { useAction } from "../useAction";
import { ConfirmAction } from "../ConfirmAction";
import type { ActivityController } from "./Activity";
import { Logs } from "./Logs";
import { PhpStack } from "./PhpStack";
import { ProjectConfiguration, ProjectImport } from "./ProjectConfiguration";
import { ProjectDatabases } from "./ProjectDatabases";
import { ProjectSite, type SiteDrafts } from "./ProjectSite";
import { DatabaseTransfers } from "./DatabaseTransfers";
import { ProjectPackages } from "./ProjectPackages";
import { ProjectActions } from "./ProjectActions";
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
  onActivity: (id?: string) => void;
  databases: Databases | null;
  databaseError: string;
  databaseLoading: boolean;
  onDatabases: (view: Databases) => void;
  onDatabaseRefresh: () => void;
  onManageDatabaseInstances: (setup?: boolean) => void;
  onManageComponents: (role?: string) => void;
  onWebSettings: (focus: string) => void;
  siteDrafts: SiteDrafts;
  target: WorkspaceTarget | undefined;
  onTarget: (target: WorkspaceTarget, returnable?: boolean) => void;
  onReturnToSite?: () => void;
  recoveredInstall?: { id: string; scopeId?: string };
  onInstallRetried: () => void;
};

type ProjectsProps = Omit<WorkspaceProps, "project"> & {
  projects: Project[];
  available: boolean;
  selected: Project | null;
  importOpen: boolean;
  onOpenImport: () => void;
  onDirectory: () => void;
  directoryStatus?: ReactNode;
  onSelect: (id: string) => void;
  onImport: (project: Project) => void;
  onForget: (id: string) => void;
  onCreateProject: () => void;
};

export function Projects({
  projects, available, selected, importOpen, onOpenImport, onDirectory, directoryStatus, onSelect, onImport, onForget, onCreateProject, ...workspace
}: ProjectsProps) {
  const { states, run } = useAction();
  const heading = useRef<HTMLHeadingElement>(null);
  const importHeading = useRef<HTMLHeadingElement>(null);
  const focusOnNavigation = useRef(false);
  const { enabled } = workspace;
  const lifecycleKey = `lifecycle.${selected?.id ?? ""}`;
  const showImport = importOpen;
  const view = showImport ? "import" : `projects:${selected?.id ?? ""}`;

  useEffect(() => {
    if (focusOnNavigation.current) {
      (showImport ? importHeading.current : heading.current)?.focus();
      focusOnNavigation.current = false;
    }
  }, [view]);

  function navigate(id: string) {
    focusOnNavigation.current = true;
    onSelect(id);
  }

  function openImport() {
    focusOnNavigation.current = true;
    onOpenImport();
  }

  return (
    <div className="projects-screen">
      <div hidden={!showImport} className="project-import-panel">
        <header className="projects-toolbar">
          <h2 ref={importHeading} tabIndex={-1}>Import project</h2>
          <button type="button" className="btn" onClick={() => {
            focusOnNavigation.current = true;
            onDirectory();
          }}>Back to Projects</button>
        </header>
        <ProjectImport enabled={enabled && showImport && workspace.visible} onImport={(project) => {
          focusOnNavigation.current = true;
          onImport(project);
        }} />
        {projects.length === 0 && <details className="project-manifest-example">
          <summary>Example manifest</summary>
          <pre className="output">{MANIFEST_EXAMPLE}</pre>
        </details>}
      </div>
      {!available ? null : selected ? <div hidden={showImport}>
        <div className="projects-toolbar" hidden={workspace.target?.tab === "Dependencies"}>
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
        </div>
        <Workspace key={selected.id} project={selected} heading={heading} onForget={onForget} {...workspace}
          lifecycle={states[lifecycleKey]}
          onLifecycle={(invoke) => run(lifecycleKey, async () => {
            try { workspace.onProject(await invoke(selected.id)); }
            finally { workspace.refreshProjects(); }
          })} />
      </div> : <section hidden={showImport} aria-labelledby="project-directory-heading">
        <header className="projects-toolbar">
          <h2 id="project-directory-heading" ref={heading} tabIndex={-1}>All projects</h2>
          <div className="project-navigation">
            <button type="button" className="btn primary" disabled={!enabled} onClick={onCreateProject}>New project</button>
            <button type="button" className="btn" disabled={!enabled} onClick={openImport}>Import project</button>
          </div>
        </header>
        {directoryStatus}
        {projects.length === 0 ? <div className="project-panel">
          <h3>No projects yet</h3>
          <p className="hint">Import an existing folder or create a starter project.</p>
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

const tabs = ["Overview", "Stack", "Databases", "Logs", "Site", "Configuration"] as const;
type Tab = typeof tabs[number] | "Dependencies";
export type WorkspaceTarget = { tab?: Tab; scopeId?: string; serviceId?: string; instanceId?: string; role?: string; focus?: string };

function Workspace({ project, heading, engineId, packages, packagesReady, front, frontError, refreshFront, enabled, visible, onFront, onProject, refreshProjects,
  activity, onActivity, lifecycle, onLifecycle, onForget, databases, databaseError, databaseLoading, onDatabases, onDatabaseRefresh,
  onManageDatabaseInstances, onManageComponents, onWebSettings,
  siteDrafts, target, onTarget, onReturnToSite, recoveredInstall, onInstallRetried }: WorkspaceProps & {
  heading: Ref<HTMLHeadingElement>;
  onForget: (id: string) => void;
  lifecycle?: { pending: boolean; error: string };
  onLifecycle: (invoke: (id: string) => Promise<Project>) => Promise<boolean>;
}) {
  const tabKey = `project-tab.${project.id}`;
  const requestedTab = target?.tab ?? tabs.find((item) => item === recalled(tabKey)) ?? "Overview";
  const [configurationOpened, setConfigurationOpened] = useState(requestedTab === "Configuration");
  const hasPhp = project.scopes.some((scope) => scope.runtime === "php");
  const visibleTabs = hasPhp ? tabs : tabs.filter((item) => item !== "Stack");
  const tab = requestedTab === "Stack" && !hasPhp ? "Overview" : requestedTab;
  const [backupTarget, setBackupTarget] = useState<{ selection: string }>();
  const tabRefs = useRef<Partial<Record<Tab, HTMLButtonElement | null>>>({});
  const state = projectState(project);
  const { states: projectActions, run: runProjectAction } = useAction();
  const published = front?.sites.some((site) => site.projectId === project.id) ?? false;
  const operationActive = activity.dependencyBusy(project.id) || activity.databaseTransferPending(project.id)
    || activity.databaseTransferEntry(project.id)?.state === "running"
    || activity.entries.some((entry) => entry.projectId === project.id && entry.state === "running");
  const removable = enabled && !published && !operationActive && !lifecycle?.pending &&
    !project.services.some((service) => service.pid != null || ["starting", "running", "stopping", "orphaned"].includes(service.state));
  const blockers = new Map<string, { scopeId: string; runtime: string; reason: string; services: string[] }>();
  for (const service of project.services) {
    const scope = project.scopes.find((item) => item.id === service.scopeId);
    const reason = service.runtimeBlocker ||
      (scope && !scope.selections.some((item) => item.role === service.runtime) ? "No runtime is selected." : "");
    if (!reason) continue;
    const key = `${service.scopeId}:${service.runtime}:${reason}`;
    const existing = blockers.get(key);
    if (existing) existing.services.push(service.id);
    else blockers.set(key, { scopeId: service.scopeId, runtime: service.runtime, reason, services: [service.id] });
  }
  const missingRuntime = lifecycle?.error.includes("runtime_missing");
  function openPackages() {
    onTarget({ tab: "Dependencies", scopeId: recoveredInstall?.scopeId ?? (tab === "Overview" ? target?.scopeId : undefined),
      focus: "project-packages-heading" }, true);
  }
  function chooseRuntime(scopeId: string, role: string) {
    onTarget({ tab: "Dependencies", scopeId, role, focus: `select:${scopeId}:${role}` }, true);
  }
  useEffect(() => {
    if (tab === "Configuration") setConfigurationOpened(true);
  }, [tab]);
  useEffect(() => {
    if (!visible || !target?.focus) return;
    const frame = requestAnimationFrame(() => {
      const field = document.getElementById(target.focus!);
      if (field && field.getClientRects().length && !field.matches(":disabled")) field.focus();
      else if (tab === "Dependencies") document.getElementById("project-packages-heading")?.focus();
      else tabRefs.current[tab]?.focus();
    });
    return () => cancelAnimationFrame(frame);
  }, [target, visible, tab, packagesReady, configurationOpened]);
  function select(next: Tab) {
    onTarget({ tab: next });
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
    <>
      <section className="project-workspace" aria-labelledby="detail-heading" hidden={tab === "Dependencies"}>
        <header className="project-workspace-heading">
          <div>
            <div className="project-title">
              <h2 data-workspace-heading id="detail-heading" ref={heading} tabIndex={-1}>{project.name}</h2>
              <span className={pill(state)}>{state === "empty" ? "No services" : state}</span>
            </div>
            <p className="path mono">{project.root}</p>
          </div>
          <div className="project-lifecycle">
            {lifecycleActions(project).map(({ label, invoke, confirm }, index) => confirm ? (
              <ConfirmAction key={label} label={label} confirmLabel={label + " " + project.name} consequence={confirm}
                disabled={!enabled || lifecycle?.pending || (label === "Restart" && blockers.size > 0)} onConfirm={() => void onLifecycle(invoke)} />
            ) : (
              <button key={label} type="button" className={index === 0 ? "btn primary" : "btn"}
                disabled={!enabled || lifecycle?.pending || (label === "Start" && blockers.size > 0)}
                onClick={() => void onLifecycle(invoke)}>
                {label}
              </button>
            ))}
            {lifecycle?.pending ? <span role="status" className="hint">Updating project…</span> : null}
            <button type="button" className="btn" id="manage-project-packages" onClick={openPackages}>Manage packages</button>
            <ProjectActions projectName={project.name} canRemove={removable} pending={projectActions.remove?.pending}
              error={projectActions.remove?.error} onRemove={() => void runProjectAction("remove", async () => {
                await api.forgetProject(project.id);
                onForget(project.id);
              })} />
          </div>
        </header>
        {blockers.size > 0 && <ul className="slips" aria-label="Startup blockers">
          {[...blockers.entries()].map(([key, { scopeId, runtime, reason, services }]) => <li className="notice" key={key}>
            <span>{scopeId} · {services.join(", ")} · {reason}</span>
            <button type="button" className="btn" onClick={() => chooseRuntime(scopeId, runtime)}>
              Choose {runtime} for {scopeId}
            </button>
          </li>)}
        </ul>}
        {lifecycle?.error ? <div className="notice" role="alert">
          <span>Could not update {project.name}. {lifecycle.error}</span>
          <button type="button" className="btn" onClick={() => missingRuntime ? openPackages() : select("Logs")}>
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
            onClick={() => select(item)} onKeyDown={(event) => onTabKey(event, index)}>{item === "Databases" ? "Project databases" : item}</button>)}
        </div>
        {visibleTabs.map((item) => (
          <div key={item} className="project-tabpanel" data-focus-target={tab === item ? target?.focus : undefined} id={`workspace-${item}`} role="tabpanel" tabIndex={0} aria-labelledby={`tab-${item}`} hidden={tab !== item}>
            {tab === item && item === "Overview" ? <Overview project={project} packages={packages} packagesReady={packagesReady}
              enabled={enabled} refreshProjects={refreshProjects} onManageComponents={onManageComponents} onSite={() => select("Site")} onLogs={(serviceId) => onTarget({ tab: "Logs", serviceId, focus: "service-log-output" }, true)}
              onAddService={() => onTarget({ tab: "Configuration", focus: "add-project-service" }, true)} /> : null}
            {tab === item && item === "Stack" ? <PhpStack project={project} enabled={enabled && visible}
              activity={activity} onActivity={onActivity} refreshProjects={refreshProjects} scopeId={target?.scopeId}
              onScope={(scopeId) => onTarget({ tab: "Stack", scopeId })} onDependencies={(scopeId) => chooseRuntime(scopeId, "php")} /> : null}
            {tab === item && item === "Databases" ? <>
              {enabled && databaseError ? <div className="notice" role="alert"><span>Could not load database connections. {databaseError}</span>
                <button type="button" className="btn" disabled={databaseLoading} onClick={onDatabaseRefresh}>Retry database connections</button>
              </div> : !databases && enabled ? <p className="hint" role="status">Loading database connections for {project.name}…</p> : null}
              {databases && <>
              <ProjectDatabases projectId={project.id} services={project.services} databases={databases} enabled={enabled && visible}
                onDatabases={onDatabases} onManageInstances={onManageDatabaseInstances} onRefresh={onDatabaseRefresh}
                instanceTarget={target?.instanceId} onBackup={(selection) => setBackupTarget({ selection })} />
              <DatabaseTransfers projectId={project.id} databases={databases} enabled={enabled && visible}
                activity={activity} onActivity={onActivity} backupTarget={backupTarget} />
              </>}
            </> : null}
            {tab === item && item === "Logs" ? <Logs projectId={project.id} services={project.services} serviceTarget={target?.serviceId} enabled={enabled && visible} /> : null}
            {tab === item && item === "Site" ? <ProjectSite projectId={project.id} services={project.services}
              front={front} frontError={frontError} refreshFront={refreshFront} enabled={enabled && visible}
              onFront={onFront} onWebSettings={onWebSettings} drafts={siteDrafts}
              onAddService={() => onTarget({ tab: "Configuration", focus: "add-project-service" }, true)} /> : null}
            {item === "Configuration" && configurationOpened ? <ProjectConfiguration project={project} engineId={engineId} enabled={enabled}
              published={published} operationActive={operationActive}
              onActivity={onActivity} onSite={() => select("Site")} onSaved={onReturnToSite} onProject={onProject} /> : null}
          </div>
        ))}
      </section>
      {tab === "Dependencies" && <ProjectPackages project={project} packages={packages} packagesReady={packagesReady}
        enabled={enabled && visible} onProject={onProject} activity={activity} onActivity={onActivity}
        onManageComponents={onManageComponents} scopeTarget={target?.scopeId} showTools={Boolean(target?.role)}
        onScope={(scopeId) => onTarget({ tab: "Dependencies", scopeId })} recoveredInstall={recoveredInstall}
        onInstallRetried={onInstallRetried} />}
    </>
  );
}

function Overview({ project, packages, packagesReady, enabled, refreshProjects, onManageComponents, onSite, onLogs, onAddService }:
  Pick<WorkspaceProps, "project" | "packages" | "packagesReady" | "enabled" | "refreshProjects" | "onManageComponents"> & { onSite: () => void; onLogs: (id: string) => void; onAddService: () => void }) {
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
        {project.services.length === 0 ? <div className="row">
          <button type="button" id="overview-add-service" className="btn primary" onClick={onAddService}>Add service</button>
          <button type="button" className="btn" onClick={onSite}>Publish static files</button>
        </div> :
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
                  {["failed", "crashed", "running", "stopped"].includes(service.state) && <button type="button" className="btn ghost" id={`service-logs:${service.id}`} onClick={() => onLogs(service.id)}>View logs</button>}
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
          Record missing runtimes in <button type="button" className="btn ghost" onClick={() => onManageComponents(roles.find((role) => !packages.some((item) => item.name === role)))}>Components</button>.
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
