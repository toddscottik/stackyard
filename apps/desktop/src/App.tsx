import { useCallback, useEffect, useRef, useState } from "react";
import { api, engineAvailable, type Project } from "./api";
import { isMac, Shell, type Section } from "./Shell";
import { Projects } from "./panels/Projects";
import { Components } from "./panels/Components";
import { DatabasesScreen } from "./panels/Databases";
import { CreateProject } from "./panels/CreateProject";
import { Settings, type SettingsTab } from "./panels/Settings";
import { Activity, useActivity } from "./panels/Activity";
import { recalled, remember } from "./preferences";
import { useResource } from "./useResource";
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

export function App() {
  const [section, setSection] = useState<Section>("projects");
  const [settingsTab, setSettingsTab] = useState<SettingsTab>("General");
  const [selectedId, setSelectedId] = useState(() => recalled("project"));
  const selection = useRef(selectedId);
  const [workspaceRequest, setWorkspaceRequest] = useState(0);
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

  const chooseProject = useCallback((id: string) => {
    selection.current = id;
    setSelectedId(id);
    remember("project", id);
  }, []);
  const known = projects.value;
  useEffect(() => {
    if (known?.length && selectedId !== "" && !known.some((project) => project.id === selectedId)) {
      chooseProject(known[0].id);
    }
  }, [known, selectedId, chooseProject]);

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

  const selected = known?.find((project) => project.id === selectedId) ?? null;
  const inventoryReady = packages.value !== undefined && catalog.value !== undefined && !packages.error && !catalog.error;
  const showPostgresSetup = isMac && inventoryReady
    && !catalog.value?.some((item) => item.kind === "server" && item.name === "postgres")
    && !packages.value?.some((item) => item.kind === "server" && item.name === "postgres");

  function openComponents() {
    setSection("components");
  }

  function openSettings(tab: SettingsTab) {
    setSettingsTab(tab);
    setSection("settings");
  }

  return (
    <Shell section={section} onSelect={setSection} engineId={enabled ? engineId : null}>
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
      <div hidden={section !== "projects"}>
        {enabled ? <ResourceNotice name="projects" resource={projects} /> : null}
        {enabled && selected && <ResourceNotice name="installed components" resource={packages} />}
        <Projects
          projects={known ?? []}
          available={known !== undefined}
          selected={selected}
          workspaceRequest={workspaceRequest}
          engineId={engineId}
          onSelect={chooseProject}
          onImport={(project) => {
            updateProject(project);
            if (selection.current === selectedId) chooseProject(project.id);
          }}
          onForget={(id) => {
            const remaining = (known ?? []).filter((project) => project.id !== id);
            projects.update((items) => (items ?? []).filter((project) => project.id !== id));
            if (selection.current === id) chooseProject(remaining[0]?.id ?? "");
            databases.refresh();
          }}
          onProject={updateProject}
          packages={packages.value ?? []}
          packagesReady={packages.value !== undefined && !packages.error}
          enabled={enabled && !projects.error}
          visible={section === "projects"}
          front={front.error ? null : front.value ?? null}
          frontError={front.error}
          refreshFront={front.refresh}
          onFront={(value) => front.update(() => value)}
          refreshProjects={projects.refresh}
          activity={activity}
          onActivity={() => setSection("activity")}
          databases={databases.error ? null : databases.value ?? null}
          databaseError={databases.error}
          databaseLoading={databases.loading}
          onDatabases={(value) => databases.update(() => value)}
          onDatabaseRefresh={databases.refresh}
          onManageDatabaseInstances={() => setSection("databases")}
          onCreateProject={() => setSection("create")}
          onManageComponents={openComponents}
          showPostgresSetup={showPostgresSetup}
          onWebSettings={() => openSettings("Web")}
        />
      </div>
      <div hidden={section !== "create"}>
        {enabled && <ResourceNotice name="installed components" resource={packages} />}
        {enabled && <ResourceNotice name="component catalog" resource={catalog} />}
        <CreateProject key={probe.value?.dataDir} dataDir={probe.value?.dataDir} enabled={enabled} packages={packages.value ?? []} catalog={catalog.value ?? []}
          inventoryReady={inventoryReady} activity={activity} onGenerated={updateProject} onPackagesChanged={packages.refresh}
          onActivity={() => setSection("activity")} showPostgresSetup={showPostgresSetup} onManageComponents={openComponents}
          onOpenProject={(id, tab = "Overview") => {
            remember(`project-tab.${id}`, tab);
            chooseProject(id);
            setWorkspaceRequest((current) => current + 1);
            setSection("projects");
          }} />
      </div>
      <div hidden={section !== "components"}>
        {enabled ? <ResourceNotice name="installed components" resource={packages} /> : null}
        {enabled ? <ResourceNotice name="component catalog" resource={catalog} /> : null}
        {enabled ? <ResourceNotice name="component references" resource={componentUses} /> : null}
        <Components catalog={catalog.value ?? []} packages={packages.value ?? []} desktop={enabled}
          inventoryReady={inventoryReady}
          visible={section === "components"} engineId={engineId}
          projects={known ?? []} uses={componentUses.error ? undefined : componentUses.value ?? undefined}
          activity={activity} onActivity={() => setSection("activity")}
          onDataSettings={() => openSettings("Data")}
          onRefresh={() => { packages.refresh(); componentUses.refresh(); projects.refresh(); }} />
      </div>
      <div hidden={section !== "databases"}>
        {enabled ? <ResourceNotice name="databases" resource={databases} /> : null}
        {enabled ? <ResourceNotice name="installed components" resource={packages} /> : null}
        {enabled ? <ResourceNotice name="component catalog" resource={catalog} /> : null}
        <DatabasesScreen databases={databases.error ? null : databases.value ?? null} packages={packages.value ?? []} catalog={catalog.value ?? []}
          projects={known ?? []} desktop={enabled} inventoryReady={inventoryReady} onDatabases={(value) => databases.update(() => value)}
          onInstall={activity.startInstall} onActivity={() => setSection("activity")} onRefresh={refreshPackagesAndDatabases}
          showPostgresSetup={showPostgresSetup} onManageComponents={openComponents} />
      </div>
      {section === "activity" ? <Activity controller={activity} onComponents={() => setSection("components")} /> : null}
      <div hidden={section !== "settings"}>
        <Settings desktop={enabled} engineId={engineId} front={front.error ? null : front.value ?? null}
          frontError={front.error} onFront={(value) => front.update(() => value)} refreshFront={front.refresh}
          tab={settingsTab} onTab={setSettingsTab}
          native={desktop} status={enabled ? probe.value : undefined} onPackagesChanged={refreshPackagesAndDatabases} />
      </div>
    </Shell>
  );
}
