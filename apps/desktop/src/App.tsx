import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api, engineAvailable, type Project } from "./api";
import { isMac, Shell, type Section } from "./Shell";
import { Projects, type WorkspaceTarget } from "./panels/Projects";
import { Components } from "./panels/Components";
import { DatabasesScreen } from "./panels/Databases";
import { CreateProject, CreationProgress } from "./panels/CreateProject";
import { Settings, type SettingsTab } from "./panels/Settings";
import { Activity, useActivity } from "./panels/Activity";
import { recalled, remember } from "./preferences";
import { useResource } from "./useResource";
import { expectedProject, useCreation, type CreationAttempt } from "./creation";
import type { SiteDrafts } from "./panels/ProjectSite";
import { useAction } from "./useAction";

function ResourceNotice({ name, resource }: {
  name: string;
  resource: { value: unknown; error: string; loading: boolean; refresh: () => void };
}) {
  if (resource.error) {
    return <div className="notice" role="alert">
      <span>Could not load {name}. {resource.error}</span>
      <button type="button" className="btn" disabled={resource.loading} onClick={resource.refresh}>Retry {name}</button>
    </div>;
  }
  return resource.loading && resource.value === undefined
    ? <p className="hint" role="status">Loading {name}…</p>
    : null;
}

type Destination =
  | { section: "projects"; view: "directory" | "import" }
  | { section: "projects"; view: "create"; key: string }
  | ({ section: "projects"; view: "project"; id: string } & WorkspaceTarget)
  | { section: "components"; role?: string }
  | { section: "databases"; view?: "setup" }
  | { section: "activity"; operationId?: string }
  | { section: "settings"; tab: SettingsTab; focus?: string };

type ReturnEntry = { destination: Destination; trigger: HTMLElement | null; triggerId?: string; label: string };

export function App() {
  const [destination, setDestination] = useState<Destination>(() => {
    const id = recalled("project");
    return id ? { section: "projects", view: "project", id } : { section: "projects", view: "directory" };
  });
  const [returns, setReturns] = useState<ReturnEntry[]>([]);
  const [notification, setNotification] = useState<{ project: Project; scopeId?: string; message: string }>();
  const current = useRef(destination);
  const returnStack = useRef(returns);
  returnStack.current = returns;
  const lastProject = useRef(recalled("project") ?? "");
  const section = destination.section;
  const settingsTab = section === "settings" ? destination.tab : "General";

  function navigate(next: Destination) {
    current.current = next;
    setDestination(next);
  }
  function directory() {
    navigate({ section: "projects", view: "directory" });
    requestAnimationFrame(() => document.getElementById("project-directory-heading")?.focus());
  }
  function selectSection(section: Section) {
    setReturns([]);
    if (section === "settings") navigate({ section, tab: "General" });
    else if (section === "projects") {
      const id = lastProject.current;
      navigate(id ? { section, view: "project", id } : { section, view: "directory" });
    } else navigate({ section });
  }
  const desktop = engineAvailable();
  const probe = useResource(api.probeStatus, { enabled: desktop, pollMs: 2500 });
  const { run, states } = useAction();
  const setStatus = probe.update;
  const startEngine = useCallback(() => run("connect", async () => {
    const status = await api.status();
    setStatus(() => status);
  }), [run, setStatus]);
  useEffect(() => {
    if (desktop) void startEngine();
  }, [desktop, startEngine]);

  const enabled = desktop && Boolean(probe.value) && !probe.error;
  const engineId = probe.value?.pid ?? null;
  const projects = useResource(api.projects, { enabled, identity: probe.value?.dataDir, pollMs: 1200 });
  const refreshProjects = projects.refresh;
  const projectEngine = useRef(engineId);
  useEffect(() => {
    if (enabled && projectEngine.current !== null && projectEngine.current !== engineId) refreshProjects();
    projectEngine.current = engineId;
  }, [enabled, engineId, refreshProjects]);
  const packages = useResource(api.packages, { enabled, identity: engineId });
  const componentUses = useResource(api.packageUses, { enabled: enabled && section === "components", identity: engineId });
  const catalog = useResource(api.catalog, { enabled, identity: engineId });
  const front = useResource(api.front, { enabled, identity: engineId, pollMs: section === "projects" || section === "settings" ? 3000 : 0 });
  const databases = useResource(api.databases, {
    enabled, identity: engineId, pollMs: section === "databases" || section === "projects" ? 3000 : 0,
  });
  const activity = useActivity({ enabled, engineId, onInstalled: packages.refresh });

  function openProject(id: string, tab?: "Overview" | "Dependencies", scopeId?: string) {
    lastProject.current = id;
    remember("project", id);
    navigate({ section: "projects", view: "project", id, tab, scopeId, focus: "detail-heading" });
  }
  const known = projects.value;
  const projectDestination = section === "projects" && destination.view === "project" ? destination
    : returns.find((entry) => entry.destination.section === "projects" && entry.destination.view === "project")?.destination;
  const target = projectDestination?.section === "projects" && projectDestination.view === "project" ? projectDestination : undefined;
  const selectedId = target?.id ?? "";
  const selected = known?.find((project) => project.id === selectedId) ?? null;

  function detour(next: Destination) {
    const source = current.current;
    const projectTab = source.section === "projects" && source.view === "project"
      ? source.tab ?? recalled(`project-tab.${source.id}`) ?? "Overview" : undefined;
    const label = source.section === "projects" && source.view === "project"
      ? `${known?.find((project) => project.id === source.id)?.name ?? "Project"} · ${source.tab === "Dependencies" ? "Packages" : projectTab === "Dependencies" ? "Overview" : projectTab}`
      : source.section === "projects" && source.view === "create" ? "project setup"
      : source.section === "databases" ? "Database instances"
      : source.section[0].toUpperCase() + source.section.slice(1);
    const trigger = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setReturns((entries) => [...entries, { destination: source, trigger, triggerId: trigger?.id, label }]);
    navigate(next);
  }
  function returnToTask() {
    const entries = returnStack.current;
    const entry = entries.at(-1);
    if (!entry) return;
    setReturns(entries.slice(0, -1));
    const source = entry.destination;
    navigate("focus" in source ? { ...source, focus: undefined } : source);
    requestAnimationFrame(() => {
      const trigger = entry.trigger?.isConnected ? entry.trigger : entry.triggerId ? document.getElementById(entry.triggerId) : null;
      if (trigger?.getClientRects().length && !trigger.matches(":disabled")) trigger.focus();
      else {
        const heading = [...document.querySelectorAll<HTMLElement>("main [data-workspace-heading]")].find((item) => item.getClientRects().length);
        (heading ?? document.getElementById("section-heading"))?.focus();
      }
    });
  }

  function updateProject(project: Project) {
    projects.update((items) => [
      ...(items ?? []).filter((item) => item.id !== project.id),
      project,
    ].sort((a, b) => a.name.localeCompare(b.name)));
  }
  function refreshPackagesAndDatabases() {
    packages.refresh();
    databases.refresh();
    componentUses.refresh();
  }

  const inventoryReady = packages.value !== undefined && catalog.value !== undefined && !packages.error && !catalog.error;
  const showPostgresSetup = isMac && inventoryReady
    && !catalog.value?.some((item) => item.kind === "server" && item.name === "postgres")
    && !packages.value?.some((item) => item.kind === "server" && item.name === "postgres");

  function generationCompleted(attempt: CreationAttempt, project: Project) {
    updateProject(project);
    packages.refresh();
    if (attempt.kind !== "generate") return;
    const scope = project.scopes.find((item) => item.manager === attempt.plan.request.manager) ?? project.scopes[0];
    const currentView = current.current;
    if (currentView.section === "projects" && currentView.view === "create" && currentView.key === attempt.key) {
      openProject(project.id, "Overview", scope?.id);
    } else {
      setNotification({ project, scopeId: scope?.id, message: "Project created" });
    }
  }

  const dataDir = probe.value?.dataDir;
  const previousProfile = useRef(dataDir);
  useEffect(() => {
    if (!dataDir) return;
    if (previousProfile.current && previousProfile.current !== dataDir) {
      lastProject.current = "";
      setReturns([]);
      setNotification(undefined);
      navigate({ section: "projects", view: "directory" });
    }
    previousProfile.current = dataDir;
  }, [dataDir]);
  const siteDrafts = useMemo<SiteDrafts>(() => new Map(), [dataDir]);
  const creation = useCreation(dataDir, activity, generationCompleted);
  const legacyInstall = creation.attempts.find((item) => item.kind === "install" && expectedProject(item) === selectedId
    && creation.results[item.key]?.project?.root === selected?.root);
  const legacyScope = selected?.scopes.find((item) => item.manager === legacyInstall?.plan.request.manager)?.id;
  const createView = section === "projects" && destination.view === "create" ? destination : undefined;
  const attempt = creation.attempts.find((item) => item.key === createView?.key);
  const pendingAttempts = creation.attempts.filter((item) => item.kind === "generate" || !creation.results[item.key]?.project);
  const lastReturn = returns.at(-1);
  const databaseSetup = section === "databases" ? destination.view === "setup"
    : returns.some(({ destination }) => destination.section === "databases" && destination.view === "setup");
  const databaseProjectReturn = lastReturn?.destination.section === "projects" && lastReturn.destination.view === "project";

  function closeDatabaseSetup() {
    navigate({ section: "databases" });
    requestAnimationFrame(() => document.getElementById("database-instances")?.focus());
  }

  function useDatabaseInstance(instanceId: string) {
    const entries = returnStack.current;
    const source = entries.at(-1)?.destination;
    if (current.current.section !== "databases" || source?.section !== "projects" || source.view !== "project") return false;
    setReturns(entries.slice(0, -1));
    navigate({ ...source, tab: "Databases", instanceId, focus: "project-database-instance" });
    return true;
  }

  function openComponents(role?: string) { detour({ section: "components", role }); }
  function openSettings(tab: SettingsTab, focus?: string) { detour({ section: "settings", tab, focus }); }
  function openActivity(operationId?: string) { detour({ section: "activity", operationId }); }

  const focusTarget = section === "settings" ? destination.focus : undefined;
  useEffect(() => {
    if (!focusTarget) return;
    const frame = requestAnimationFrame(() => {
      const field = document.getElementById(focusTarget);
      if (field) {
        field.tabIndex = -1;
        field.focus();
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [focusTarget]);

  return (
    <Shell section={section} onSelect={selectSection} engineId={enabled ? engineId : null}>
      {!desktop ? <p className="notice" role="status">Open the Stackyard desktop window to reach the engine.</p> : null}
      {desktop && !enabled ? (
        <div className="notice" role="status">
          <span>{states.connect?.pending ? "Connecting to the engine…" : "Engine offline. Reconnect to manage this machine."}</span>
          {states.connect?.error ? <span>{states.connect.error}</span> : null}
          <button type="button" className="btn" disabled={states.connect?.pending} onClick={() => void startEngine()}>
            Retry connection
          </button>
        </div>
      ) : null}
      {lastReturn && <div className="row task-return">
        <button type="button" className="btn" onClick={returnToTask}>Back to {lastReturn.label}</button>
      </div>}
      {notification && <div className="notice" role="status">
        <span>{notification.message} · {notification.project.name}</span>
        <button type="button" className="btn" onClick={() => {
          openProject(notification.project.id, "Overview", notification.scopeId);
          setNotification(undefined);
        }}>Open project</button>
        <button type="button" className="btn ghost" onClick={() => setNotification(undefined)}>Dismiss</button>
      </div>}
      {selectedId && !selected && known && section === "projects" && <p className="notice" role="status">This project is no longer available.</p>}
      <div hidden={section !== "projects" || Boolean(createView)}>
        {enabled ? <ResourceNotice name="projects" resource={projects} /> : null}
        {enabled && selected && <ResourceNotice name="installed components" resource={packages} />}
        <Projects key={dataDir}
          projects={known ?? []}
          available={known !== undefined}
          selected={selected}
          importOpen={section === "projects" && destination.view === "import"}
          onOpenImport={() => navigate({ section: "projects", view: "import" })}
          onDirectory={directory}
          directoryStatus={pendingAttempts.length > 0 && <ul className="slips">
            {pendingAttempts.map((item) => <li key={item.key}><button type="button" className="btn"
              onClick={() => navigate({ section: "projects", view: "create", key: item.key })}>
              Resume setup for {item.plan.request.name}
            </button></li>)}
          </ul>}
          engineId={engineId}
          onSelect={(id) => id ? openProject(id) : directory()}
          onImport={(project) => {
            updateProject(project);
            const view = current.current;
            if (view.section === "projects" && view.view === "import") openProject(project.id);
            else setNotification({ project, message: "Project imported" });
          }}
          onForget={(id) => {
            projects.update((items) => (items ?? []).filter((project) => project.id !== id));
            if (lastProject.current === id) {
              lastProject.current = "";
              remember("project", "");
            }
            if (current.current.section === "projects" && current.current.view === "project" && current.current.id === id) directory();
            databases.refresh();
          }}
          onProject={updateProject}
          packages={packages.value ?? []}
          packagesReady={packages.value !== undefined && !packages.error}
          enabled={enabled && !projects.error}
          visible={section === "projects" && !createView && destination.view !== "import"}
          siteDrafts={siteDrafts}
          target={target}
          onTarget={(value, returnable) => {
            if (!selectedId) return;
            const next: Destination = { section: "projects", view: "project", id: selectedId, ...value };
            if (returnable) detour(next);
            else navigate(next);
          }}
          onReturnToSite={lastReturn?.destination.section === "projects" && lastReturn.destination.view === "project"
            && lastReturn.destination.tab === "Site" ? () => {
              const view = current.current;
              if (view.section === "projects" && view.view === "project" && view.id === selectedId
                && view.tab === "Configuration") returnToTask();
            } : undefined}
          recoveredInstall={legacyInstall && { id: legacyInstall.id, scopeId: legacyScope }}
          onInstallRetried={() => { if (legacyInstall) creation.dismiss(legacyInstall.key); }}
          front={front.error ? null : front.value ?? null}
          frontError={front.error}
          refreshFront={front.refresh}
          onFront={(value) => front.update(() => value)}
          refreshProjects={projects.refresh}
          activity={activity}
          onActivity={openActivity}
          databases={databases.error ? null : databases.value ?? null}
          databaseError={databases.error}
          databaseLoading={databases.loading}
          onDatabases={(value) => databases.update(() => value)}
          onDatabaseRefresh={databases.refresh}
          onManageDatabaseInstances={(setup) => detour({ section: "databases", view: setup ? "setup" : undefined })}
          onCreateProject={() => navigate({ section: "projects", view: "create", key: crypto.getRandomValues(new Uint32Array(2)).join("-") })}
          onManageComponents={openComponents}
          onWebSettings={(focus) => openSettings("Web", focus)}
        />
      </div>
      {createView && <section aria-label="New project">
        <div className="projects-toolbar">
          <button type="button" className="btn" onClick={directory}>Back to Projects</button>
        </div>
        {enabled && <ResourceNotice name="installed components" resource={packages} />}
        {enabled && <ResourceNotice name="component catalog" resource={catalog} />}
        {attempt ? <CreationProgress key={attempt.key} attempt={attempt} result={creation.results[attempt.key]}
          activity={activity} onActivity={openActivity} onCheck={() => creation.check(attempt.key)}
          onRetry={() => void creation.submit(attempt.plan, attempt.key)} />
          : <CreateProject key={createView.key} enabled={enabled} packages={packages.value ?? []} catalog={catalog.value ?? []}
            inventoryReady={inventoryReady} ready={activity.ready} onPackagesChanged={packages.refresh}
            onSubmit={(plan) => void creation.submit(plan, createView.key)} />}
      </section>}
      <div hidden={section !== "components"}>
        {enabled ? <ResourceNotice name="installed components" resource={packages} /> : null}
        {enabled ? <ResourceNotice name="component catalog" resource={catalog} /> : null}
        {enabled ? <ResourceNotice name="component references" resource={componentUses} /> : null}
        <Components key={dataDir} catalog={catalog.value ?? []} packages={packages.value ?? []} desktop={enabled}
          inventoryReady={inventoryReady}
          visible={section === "components"} engineId={engineId}
          roleTarget={section === "components" ? destination.role : undefined}
          projects={known ?? []} uses={componentUses.error ? undefined : componentUses.value ?? undefined}
          activity={activity} onActivity={openActivity}
          onDataSettings={() => openSettings("Data", "data-cleanup-heading")}
          onRefresh={() => { packages.refresh(); componentUses.refresh(); projects.refresh(); }} />
      </div>
      <div hidden={section !== "databases"}>
        {enabled ? <ResourceNotice name="databases" resource={databases} /> : null}
        {enabled ? <ResourceNotice name="installed components" resource={packages} /> : null}
        {enabled ? <ResourceNotice name="component catalog" resource={catalog} /> : null}
        <DatabasesScreen key={dataDir} databases={databases.error ? null : databases.value ?? null} packages={packages.value ?? []} catalog={catalog.value ?? []}
          projects={known ?? []} desktop={enabled} inventoryReady={inventoryReady} onDatabases={(value) => databases.update(() => value)}
          setup={databaseSetup} onOpenSetup={() => navigate({ section: "databases", view: "setup" })} onCloseSetup={closeDatabaseSetup}
          onCreated={(instanceId) => {
            if (previousProfile.current !== dataDir || current.current.section !== "databases" || current.current.view !== "setup") return;
            if (!useDatabaseInstance(instanceId)) closeDatabaseSetup();
          }}
          onSelectInstance={databaseProjectReturn ? useDatabaseInstance : undefined}
          installOperation={(id) => activity.entries.find((entry) => entry.operation?.catalogId === id)?.id}
          onInstall={activity.startInstall} onActivity={openActivity} onRefresh={refreshPackagesAndDatabases}
          showPostgresSetup={showPostgresSetup} onManageComponents={openComponents} />
      </div>
      {section === "activity" ? <Activity controller={activity} operationId={destination.operationId} onProject={(id, tab, scopeId) => detour({ section: "projects", view: "project", id, tab, scopeId, focus: tab === "Dependencies" ? "project-packages-heading" : "detail-heading" })} onComponents={() => openComponents()} /> : null}
      <div hidden={section !== "settings"}>
        <Settings key={dataDir} desktop={enabled} engineId={engineId} front={front.error ? null : front.value ?? null}
          frontError={front.error} onFront={(value) => front.update(() => value)} refreshFront={front.refresh}
          tab={settingsTab} onTab={(tab) => navigate({ section: "settings", tab })}
          native={desktop} status={enabled ? probe.value : undefined} onPackagesChanged={refreshPackagesAndDatabases} />
      </div>
    </Shell>
  );
}
