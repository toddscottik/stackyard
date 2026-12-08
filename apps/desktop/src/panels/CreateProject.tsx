import { useCallback, useEffect, useRef, useState } from "react";
import { api, errorText, type CatalogItem, type Installed, type Project, type CreatePlan, type CreateRequest, type ComponentChoice } from "../api";
import { forgetPreference, recalled, remember } from "../preferences";
import { useResource } from "../useResource";
import type { ActivityController } from "./Activity";
import { PostgresSetup } from "./PostgresSetup";
import "./create-project.css";

type Props = {
  dataDir?: string;
  enabled: boolean;
  packages: Installed[];
  catalog: CatalogItem[];
  inventoryReady: boolean;
  activity: ActivityController;
  onGenerated: (project: Project) => void;
  onPackagesChanged: () => void;
  onOpenProject: (id: string, tab?: "Overview" | "Dependencies" | "Databases") => void;
  onActivity: () => void;
  showPostgresSetup: boolean;
  onManageComponents: () => void;
};

type Step = "details" | "review" | "progress" | "ready";
type TaskKind = "generate" | "install";
type CreationAttempt = { plan: CreatePlan; kind: TaskKind; id: string };

function readAttempt(key: string): CreationAttempt | null {
  const saved = recalled(key);
  if (!saved) return null;
  try {
    const attempt = JSON.parse(saved) as CreationAttempt | null;
    const plan = attempt?.plan;
    if (attempt && typeof plan?.request?.name === "string" && typeof plan.target === "string" && typeof plan.fingerprint === "string"
      && Array.isArray(plan.files) && Array.isArray(plan.downloads) && Array.isArray(plan.notes)
      && (attempt.kind === "generate" || attempt.kind === "install") && typeof attempt.id === "string") {
      return attempt;
    }
  } catch {
    // A damaged or older preference cannot resume an operation.
  }
  return null;
}

const supportedRuntime = (runtime: string) => runtime.toLowerCase().includes("node") ? "node" : runtime.toLowerCase();
const recipeRuntimeLabel = (runtime: string) => supportedRuntime(runtime) === "node" ? "Node.js" : "Python";
const starterDetails: Record<string, string> = {
  "node-http": "A small HTTP server in JavaScript.",
  "next-app": "A React app with the Next.js App Router.",
  "flask-app": "A lightweight Python web app.",
  "fastapi-app": "A Python API with interactive docs.",
};

export function CreateProject({ dataDir, enabled, packages, catalog, inventoryReady, activity, onGenerated, onPackagesChanged,
  onOpenProject, onActivity, showPostgresSetup, onManageComponents }: Props) {
  const starterCatalog = useResource(api.recipes, { enabled });
  const recipes = starterCatalog.error ? [] : starterCatalog.value ?? [];
  const attemptKey = dataDir ? `create-attempt-v1.${dataDir}` : "";
  const [restored] = useState(() => attemptKey ? readAttempt(attemptKey) : null);
  const request = restored?.plan.request;
  const [recipeId, setRecipeId] = useState(request?.recipe ?? "");
  const [parent, setParent] = useState(request?.parent ?? "");
  const [name, setName] = useState(request?.name ?? "");
  const [manager, setManager] = useState(request?.manager ?? "");
  const [runtimeChoice, setRuntimeChoice] = useState(request?.runtime?.kind === "catalog" ? `catalog:${request.runtime.id}` : request?.runtime?.id ?? "");
  const [toolChoice, setToolChoice] = useState("");
  const [existingPath, setExistingPath] = useState("");
  const [plan, setPlan] = useState<CreatePlan | null>(restored?.plan ?? null);
  const [step, setStep] = useState<Step>(restored ? "progress" : "details");
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [created, setCreated] = useState<Project | null>(null);
  const [dependenciesInstalled, setDependenciesInstalled] = useState(false);
  const [generationConfirmed, setGenerationConfirmed] = useState(false);
  const [taskId, setTaskId] = useState(restored?.id ?? "");
  const [taskKind, setTaskKind] = useState<TaskKind | "">(restored?.kind ?? "");
  const [recovering, setRecovering] = useState(Boolean(restored));
  const [mayRetryGeneration, setMayRetryGeneration] = useState(false);
  const handled = useRef("");
  const checking = useRef(false);
  const stageHeading = useRef<HTMLHeadingElement>(null);
  const selectedRecipe = recipes.find((item) => item.id === recipeId);
  const recipeManagers = [...new Set(recipes.filter((item) => item.id === recipeId).flatMap((item) => item.managers))];
  const runtimeRole = selectedRecipe ? supportedRuntime(selectedRecipe.runtime) : "node";
  const runtimeCatalog = catalog.filter((item) => supportedRuntime(item.name) === runtimeRole);
  const runtimePackages = packages.filter((item) => supportedRuntime(item.name) === runtimeRole);
  const runtimeKey = runtimeChoice || runtimePackages[0]?.id || (runtimeCatalog[0] ? `catalog:${runtimeCatalog[0].id}` : "");
  const downloadRuntime = runtimeKey.startsWith("catalog:");
  const selectedRuntime = downloadRuntime
    ? runtimeCatalog.find((item) => item.id === runtimeKey.slice(8))
    : runtimePackages.find((item) => item.id === runtimeKey);
  const selectedManager = recipeManagers.includes(manager) ? manager : recipeManagers[0] ?? "";
  const target = parent.trim() && name.trim() ? `${parent.trim().replace(/[\\/]+$/, "")}${parent.includes("\\") ? "\\" : "/"}${name.trim()}` : "";
  const running = taskId ? activity.entries.find((entry) => entry.id === taskId) : undefined;
  const busyTask = running?.state === "running";
  const draftLocked = Boolean(busy) || busyTask || recovering;
  const managerOptions = [
    ...packages.filter((item) => item.name === "pnpm" && item.version.replace(/^v/, "") === "12.16.1")
      .map((item) => ({ key: `installed:${item.id}`, choice: { kind: "installed", id: item.id } as const, label: `Recorded · ${item.version} · ${item.source}` })),
    ...catalog.filter((item) => item.name === "pnpm" && item.version === "12.16.1")
      .map((item) => ({ key: `catalog:${item.id}`, choice: { kind: "catalog", id: item.id } as const, label: `Managed · ${item.version} · ${item.target}` })),
  ];
  const selectedTool = managerOptions.find((item) => item.key === toolChoice) ?? managerOptions[0];
  const planDownloads = plan?.downloads ?? [];
  const dependencyScope = created?.scopes.find((item) => item.manager === plan?.request.manager) ?? created?.scopes[0];
  const projectId = created?.id;
  const scopeId = dependencyScope?.id;
  const loadDependencies = useCallback(() => api.dependencyOverview(projectId ?? "", "", scopeId), [projectId, scopeId]);
  const dependencies = useResource(loadDependencies, { enabled: enabled && Boolean(projectId && scopeId) });
  const installBusy = projectId ? activity.dependencyBusy(projectId) : false;
  const installFailed = taskKind === "install" && !dependenciesInstalled && Boolean(error);

  useEffect(() => {
    if (step !== "details" && stageHeading.current && !stageHeading.current.closest("[hidden]")) {
      stageHeading.current.focus();
    }
  }, [step]);

  useEffect(() => {
    const starters = starterCatalog.value;
    if (starters?.length) setRecipeId((id) => starters.some((recipe) => recipe.id === id) ? id : starters[0].id);
  }, [starterCatalog.value]);

  useEffect(() => {
    if (!enabled || !activity.ready || busy || !plan || !taskKind) return;
    if (recovering || (running && running.state !== "running" && handled.current !== running.id)) {
      void recover(plan, taskKind);
    }
  }, [enabled, activity.ready, busy, recovering, running?.id, running?.state, plan, taskKind]);

  const tool: ComponentChoice | null = selectedManager === "pnpm" ? selectedTool?.choice ?? null : null;
  const requests: CreateRequest | null = selectedRecipe && selectedManager && selectedRuntime && (selectedManager !== "pnpm" || tool)
    ? { parent: parent.trim(), name: name.trim(), recipe: selectedRecipe.id, manager: selectedManager,
      runtime: { kind: downloadRuntime ? "catalog" : "installed", id: selectedRuntime.id }, tool }
    : null;

  function recordAttempt(reviewed: CreatePlan, kind: TaskKind, id = "") {
    if (attemptKey) remember(attemptKey, JSON.stringify({ plan: reviewed, kind, id }));
    setTaskId(id);
    setTaskKind(kind);
  }

  async function recover(reviewed: CreatePlan, kind: TaskKind) {
    if (checking.current) return;
    checking.current = true;
    setRecovering(false);
    setBusy("reconcile");
    setMayRetryGeneration(false);
    const projectId = reviewed.project_id ?? reviewed.request.name;
    let result = running;
    try {
      if (!result && taskId) {
        try {
          const task = await activity.recoverTask(taskId);
          result = { ...task, kind: "task", engineId: null };
        } catch (err) {
          if (!errorText(err).includes(`task ${taskId} was not found`)) throw err;
        }
      }
      if (!result && !taskId) {
        result = activity.entries.find((entry) => entry.state === "running" && (kind === "generate"
          ? entry.label === `create project ${projectId}` || entry.label === `create project ${reviewed.request.name}`
          : entry.label === `deps install ${projectId}` || entry.label.startsWith(`deps install ${projectId}/`)));
      }
      if (result?.state === "running") {
        recordAttempt(reviewed, kind, result.id);
        return;
      }
      if (result) handled.current = result.id;
      let project;
      try {
        project = await api.project(projectId);
      } catch (err) {
        if (kind !== "generate" || !errorText(err).includes(`project ${projectId} was not found`)) throw err;
        setMayRetryGeneration(true);
        setError(`${result?.message ? result.message + " " : ""}No project is registered for this plan. Retrying checks the destination and can reuse verified downloads and generated files.`);
        return;
      }
      if (project.root !== reviewed.target) {
        setError("A project with this name is registered in a different folder. Edit the plan before trying again.");
        return;
      }
      onGenerated(project);
      onPackagesChanged();
      setCreated(project);
      const generated = kind === "generate" && result?.state === "succeeded";
      if (generated) setGenerationConfirmed(true);
      const installed = kind === "install" && result?.state === "succeeded";
      setDependenciesInstalled(installed);
      setError(kind === "install" && !installed ? result?.message || "The dependency task result is unavailable." : "");
      setStep("ready");
    } catch (err) {
      if (result) handled.current = result.id;
      setError(`Could not check the creation result: ${errorText(err)}`);
    } finally {
      checking.current = false;
      setBusy("");
    }
  }

  async function browseParent() {
    setBusy("browse"); setError("");
    try { const path = await api.pickProjectParent(); if (path) { setParent(path); setPlan(null); } }
    catch (err) { setError(errorText(err)); }
    finally { setBusy(""); }
  }
  async function review() {
    if (!enabled || !inventoryReady || !requests || !name.trim() || !parent.trim()) return;
    setBusy("plan"); setError("");
    try { setPlan(await api.planCreate(requests)); setStep("review"); }
    catch (err) { setError(`Could not prepare this project: ${errorText(err)}`); }
    finally { setBusy(""); }
  }
  async function recordExisting() {
    if (!existingPath.trim()) return;
    setBusy("existing"); setError("");
    try {
      const id = await api.recordCreateRuntime(runtimeRole, existingPath.trim());
      onPackagesChanged();
      setRuntimeChoice(id);
      setExistingPath("");
      setPlan(null);
    } catch (err) { setError(`Could not record this runtime: ${errorText(err)}`); }
    finally { setBusy(""); }
  }
  async function generate() {
    if (!plan || !activity.ready || busy || busyTask || recovering) return;
    setBusy("generate"); setError(""); setMayRetryGeneration(false);
    recordAttempt(plan, "generate");
    setStep("progress");
    try {
      const task = await activity.startCreate(plan);
      recordAttempt(plan, "generate", task.id);
    } catch (err) {
      setError(`Could not confirm generation: ${errorText(err)}`);
      setRecovering(true);
    } finally { setBusy(""); }
  }
  async function installDependencies() {
    if (!plan || !created || !dependencyScope || !activity.ready || draftLocked || installBusy || !dependencies.value || dependencies.error) return;
    setBusy("install"); setError("");
    recordAttempt(plan, "install");
    setStep("progress");
    try {
      const task = await activity.startScopedInstall(created.id, dependencyScope.id);
      recordAttempt(plan, "install", task.id);
    } catch (err) {
      setError(`Could not confirm dependency installation: ${errorText(err)}`);
      setRecovering(true);
    } finally { setBusy(""); }
  }
  function resetAttempt() {
    if (attemptKey) forgetPreference(attemptKey);
    setTaskId(""); setTaskKind(""); setRecovering(false); setMayRetryGeneration(false);
    setCreated(null); setDependenciesInstalled(false); setGenerationConfirmed(false);
  }
  function edit(next: () => void) {
    if (draftLocked) return;
    if (step === "progress" || step === "ready") resetAttempt();
    next(); setPlan(null); setStep("details"); setError("");
  }

  const reviewBlocker = !enabled ? "Connect to the engine to review a starter."
    : !inventoryReady ? "Load the component inventory before reviewing the project."
    : !parent.trim() ? "Choose a parent folder."
    : !name.trim() ? "Enter a project name."
    : !selectedRecipe ? "Choose a starter."
    : !selectedRuntime ? "Choose or record a runtime."
    : !selectedManager ? "Choose a package manager."
    : !requests ? "Choose an available executable for the selected package manager."
    : "";

  return <section className="create-project" aria-label="Project creation">
    {step === "details" && <form className="create-sheet" onSubmit={(event) => {
      event.preventDefault();
      void review();
    }}>
      <div className="create-main">
        <h2>Project setup</h2>
        <div className="field">
          <label htmlFor="create-name">Project name</label>
          <input id="create-name" className="input" value={name} disabled={draftLocked}
            onChange={(event) => edit(() => setName(event.target.value))} autoComplete="off" placeholder="My web app" />
        </div>
        <div className="field">
          <label htmlFor="create-parent">Parent folder</label>
          <div className="create-path-row">
            <input id="create-parent" className="input mono" value={parent} disabled={draftLocked}
              onChange={(event) => edit(() => setParent(event.target.value))} placeholder="Choose a folder for the project" />
            <button type="button" className="btn" aria-label="Browse for parent folder" disabled={!enabled || draftLocked}
              onClick={() => void browseParent()}>Browse…</button>
          </div>
        </div>
        <div className="field">
          <label htmlFor="create-recipe">Starter</label>
          <select id="create-recipe" className="input" value={selectedRecipe?.id ?? ""} disabled={draftLocked || !recipes.length}
            onChange={(event) => edit(() => { setRecipeId(event.target.value); setManager(""); setRuntimeChoice(""); setToolChoice(""); })}>
            {!recipes.length && <option value="">{starterCatalog.loading ? "Loading starters…" : "No starters available"}</option>}
            {[...new Map(recipes.map((recipe) => [recipe.id, recipe])).values()].map((recipe) =>
              <option key={recipe.id} value={recipe.id}>{recipe.title}</option>)}
          </select>
          {selectedRecipe && <p className="hint">{starterDetails[selectedRecipe.id]}</p>}
        </div>
        {starterCatalog.error && <div className="notice" role="alert">
          <span>Could not load starters. {starterCatalog.error}</span>
          <button type="button" className="btn" disabled={!enabled || starterCatalog.loading}
            onClick={starterCatalog.refresh}>Retry starters</button>
        </div>}
        <details className="create-options" open={selectedRecipe && inventoryReady && !selectedRuntime ? true : undefined}>
          <summary>Runtime and package manager</summary>
          <div className="create-config">
            <div className="field">
              <label htmlFor="create-runtime">{recipeRuntimeLabel(runtimeRole)} runtime</label>
              <select id="create-runtime" className="input" value={runtimeKey} disabled={draftLocked}
                onChange={(event) => edit(() => setRuntimeChoice(event.target.value))}>
                <option value="">Choose a runtime</option>
                {runtimePackages.map((item) => <option key={item.id} value={item.id}>
                  {item.version} · {item.source === "managed" ? "Installed" : "Existing"} · {item.path}
                </option>)}
                {runtimeCatalog.map((item) => <option key={item.id} value={"catalog:" + item.id}>Download {item.version}</option>)}
              </select>
            </div>
            <div className="field">
              <label htmlFor="create-manager">Package manager</label>
              <select id="create-manager" className="input" value={selectedManager} disabled={draftLocked}
                onChange={(event) => edit(() => setManager(event.target.value))}>
                {!recipeManagers.length && <option value="">Choose a starter</option>}
                {recipeManagers.map((item) => <option key={item} value={item}>{item}</option>)}
              </select>
            </div>
            {selectedManager === "pnpm" && (managerOptions.length ? <div className="field">
              <label htmlFor="create-tool">pnpm 12.16.1 executable</label>
              <select id="create-tool" className="input" value={selectedTool?.key ?? ""} disabled={draftLocked}
                onChange={(event) => edit(() => setToolChoice(event.target.value))}>
                {managerOptions.map((item) => <option key={item.key} value={item.key}>{item.label}</option>)}
              </select>
            </div> : <p className="hint">This starter needs pnpm 12.16.1. Record it in Components or choose another starter.</p>)}
            <details className="create-existing" open={selectedRecipe && inventoryReady && !selectedRuntime ? true : undefined}>
              <summary>Record an existing runtime</summary>
              <div className="field">
                <label htmlFor="create-existing-path">Executable path</label>
                <input id="create-existing-path" className="input mono" value={existingPath} disabled={draftLocked}
                  onChange={(event) => edit(() => setExistingPath(event.target.value))} placeholder="Absolute path to the executable" />
              </div>
              <button type="button" className="btn" disabled={!enabled || !existingPath.trim() || draftLocked}
                onClick={() => void recordExisting()}>{busy === "existing" ? "Recording…" : "Record runtime"}</button>
            </details>
          </div>
        </details>
        {error && <p role="alert" className="action-error">{error}</p>}
      </div>
      <aside className="create-sidebar" aria-label="Project setup summary">
        <h3>Destination</h3>
        <p className={target ? "mono create-path" : "hint"}>{target || "Enter a name and choose its parent folder."}</p>
        <dl className="create-facts">
          <div><dt>Runtime</dt><dd>{selectedRuntime ? recipeRuntimeLabel(runtimeRole) + " " + selectedRuntime.version : "—"}</dd></div>
          <div><dt>Package manager</dt><dd>{selectedManager || "—"}</dd></div>
        </dl>
        {selectedRuntime && downloadRuntime && <p className="hint">The runtime will be downloaded during creation.</p>}
        {reviewBlocker && <p className="hint" id="create-blocker">{reviewBlocker}</p>}
        <button type="submit" className="btn primary" aria-describedby={reviewBlocker ? "create-blocker" : undefined}
          disabled={Boolean(reviewBlocker) || draftLocked}>{busy === "plan" ? "Preparing review…" : "Review project"}</button>
      </aside>
    </form>}

    {step === "review" && plan && <section className="create-sheet" aria-labelledby="create-review-heading">
      <div className="create-main">
        <h2 id="create-review-heading" tabIndex={-1} ref={stageHeading}>Review project</h2>
        <p className="create-title">{plan.request.name}</p>
        <p className="mono create-path">{plan.target}</p>
        <h3>Files to create</h3>
        <ul className="create-files">{plan.files.filter((file) => file !== ".stackyard-create").map((file) =>
          <li key={file}><code className="mono">{file}</code></li>)}</ul>
        <details className="create-options">
          <summary>Install and launch commands</summary>
          <dl className="create-commands">
            <div><dt>Install</dt><dd><code className="mono">{plan.install_command.join(" ")}</code></dd></div>
            <div><dt>Launch</dt><dd><code className="mono">{plan.launch_command.join(" ")}</code></dd></div>
          </dl>
        </details>
      </div>
      <aside className="create-sidebar" aria-label="Creation actions">
        <h3>Runtime downloads</h3>
        {planDownloads.length ? <ul className="create-packages">
          {planDownloads.map((item) => <li key={item.id}><strong>{item.name}</strong><span className="mono">{item.version}</span></li>)}
        </ul> : <p className="hint">Uses the selected local runtime and tools.</p>}
        {plan.virtual_environment && <p className="hint">Creation sets up a Python environment in <code className="mono">{plan.virtual_environment}</code> inside the project.</p>}
        <p className="hint">You’ll see the packages declared by the starter before installing them.</p>
        <div className="row create-actions">
          <button type="button" className="btn primary" disabled={!enabled || !activity.ready || draftLocked}
            onClick={() => void generate()}>Generate project</button>
          <button type="button" className="btn" disabled={draftLocked} onClick={() => edit(() => {})}>Back to edit</button>
        </div>
      </aside>
    </section>}

    {step === "progress" && <section className="create-sheet" aria-labelledby="create-progress-heading">
      <div className="create-main">
        <h2 id="create-progress-heading" tabIndex={-1} ref={stageHeading}>{taskKind === "generate" ? "Generating source" : "Installing dependencies"}</h2>
        <p className="create-title">{plan?.request.name}</p>
        <p role="status">{busyTask ? "Task running"
          : busy === "generate" || busy === "install" ? "Submitting the task…"
          : !activity.ready ? "Waiting for the engine…" : busy || recovering ? "Checking the result…" : running ? "Task finished" : "Task status unavailable."}</p>
        {running?.message && <pre className="output create-output" aria-label="Task output" tabIndex={0}>{running.output ?? running.message}</pre>}
        {error && <p role="alert" className="action-error">{error}</p>}
        {activity.error && <div className="notice" role="alert">
          <span>Could not refresh the task. {activity.error}</span>
          <button type="button" className="btn" disabled={!enabled} onClick={activity.refresh}>Refresh status</button>
        </div>}
        <div className="row create-actions">
          {busyTask && running && <button type="button" className="btn" disabled={!enabled || running.cancelling}
            onClick={() => void activity.cancel(running.id)}>{running.cancelling ? "Cancelling…" : "Cancel task"}</button>}
          {!busyTask && !busy && !recovering && plan && taskKind && <>
            <button type="button" className="btn" disabled={!activity.ready}
              onClick={() => mayRetryGeneration ? void generate() : setRecovering(true)}>
              {mayRetryGeneration ? "Retry generation" : "Check task status"}
            </button>
            <button type="button" className="btn" onClick={() => edit(() => {})}>Edit project details</button>
          </>}
          {taskId && <button type="button" className="btn ghost" onClick={onActivity}>View activity</button>}
        </div>
      </div>
    </section>}

    {step === "ready" && created && <section className="create-sheet" aria-labelledby="create-ready-heading">
      <div className="create-main">
        <h2 id="create-ready-heading" tabIndex={-1} ref={stageHeading}>{created.name} {generationConfirmed ? "was created" : "is registered"}</h2>
        <p className="mono create-path">{created.root}</p>
        <h3>Project dependencies</h3>
        {plan?.virtual_environment && <p className="hint">Python packages install into this project’s <code className="mono">{plan.virtual_environment}</code>.</p>}
        {!dependencyScope && <p className="hint">No dependency scope is configured for this project.</p>}
        {dependencyScope && !dependencies.value && !dependencies.error && <p className="hint" role="status">
          {enabled ? "Reading project requirements…" : "Connect to the engine to read project requirements."}
        </p>}
        {dependencies.error && <div className="notice" role="alert">
          <span>Could not read project requirements. {dependencies.error}</span>
          <button type="button" className="btn" onClick={dependencies.refresh} disabled={!enabled || dependencies.loading}>Retry requirements</button>
        </div>}
        {dependencies.value && <>
          <p className="hint">{dependencies.value.manager}{dependencies.value.inputs.length > 0 && " · " + dependencies.value.inputs.join(", ")}</p>
          {dependencies.value.packages.length > 0 ? <ul className="create-packages" aria-label="Direct dependencies">
            {dependencies.value.packages.map(({ name, requirement, group }) => <li key={group + ":" + name + ":" + requirement}>
              <strong>{name}</strong><span className="mono">{requirement}</span>
            </li>)}
          </ul> : <p className="hint">No direct packages declared.</p>}
          {dependencies.value.packages.length > 0 && <p className="hint">The package manager also resolves packages required by these dependencies.</p>}
        </>}
        {installFailed && <div className="create-failure">
          <p className="action-error" role="alert">Dependency installation didn’t finish. The project is saved.</p>
          <pre className="output create-output" aria-label="Installer output" tabIndex={0}>{running?.output ?? error}</pre>
          {running?.message.startsWith("…") && running.output === undefined && <button type="button" className="btn"
            disabled={!enabled || running.loadingOutput} onClick={() => void activity.loadOutput(running.id)}>
            {running.loadingOutput ? "Loading output…" : "Load full output"}
          </button>}
          {running?.error && <p role="alert" className="action-error">{running.error}</p>}
        </div>}
      </div>
      <aside className="create-sidebar" aria-label="Project actions">
        <h3>{dependenciesInstalled ? "Ready to open" : "Install packages"}</h3>
        <p className="hint" role="status">{dependenciesInstalled ? "Dependencies installed."
          : !activity.ready ? "Waiting for the engine to report activity."
          : installBusy ? "A dependency operation is already running for this project."
          : installFailed ? "Review the installer output before trying again." : "Missing packages may need network access."}</p>
        <div className="row create-actions">
          {!dependenciesInstalled && dependencyScope && <button type="button" className="btn primary"
            disabled={!activity.ready || draftLocked || installBusy || !dependencies.value || Boolean(dependencies.error)}
            onClick={() => void installDependencies()}>{installFailed ? "Retry dependency install" : "Install dependencies"}</button>}
          <button type="button" className={dependenciesInstalled ? "btn primary" : "btn"} disabled={draftLocked}
            onClick={() => onOpenProject(created.id)}>Open project</button>
          {installFailed && <button type="button" className="btn ghost" disabled={draftLocked}
            onClick={() => onOpenProject(created.id, "Dependencies")}>Project dependencies</button>}
          {!installFailed && <button type="button" className="btn ghost" disabled={draftLocked}
            onClick={() => onOpenProject(created.id, "Databases")}>Set up a database</button>}
          <button type="button" className="btn ghost" disabled={draftLocked} onClick={() => edit(() => setName(""))}>Create another</button>
        </div>
      </aside>
    </section>}
    {showPostgresSetup && (step === "details" || step === "ready") &&
      <div className="create-footer"><PostgresSetup onManageComponents={onManageComponents} /></div>}
  </section>;
}
