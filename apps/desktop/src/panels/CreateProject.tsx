import { useEffect, useRef, useState } from "react";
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
  onOpenProject: (id: string, tab?: "Overview" | "Databases") => void;
  onActivity: () => void;
  showPostgresSetup: boolean;
  onManageComponents: () => void;
};

type Step = "details" | "runtime" | "review" | "progress" | "ready";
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
const slugPattern = /^[a-z][a-z0-9-]{0,47}$/;
const recipeRuntimeLabel = (runtime: string) => runtime.toLowerCase().includes("node") ? "Node.js" : runtime;
function validProjectName(value: string) {
  const name = value.trim();
  const reserved = /^(con|prn|aux|nul|default)$/.test(name) || /^(com|lpt)[0-9]$/.test(name);
  return slugPattern.test(name) && !reserved;
}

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
  const [notice, setNotice] = useState("");
  const [created, setCreated] = useState<Project | null>(null);
  const [dependenciesInstalled, setDependenciesInstalled] = useState(false);
  const [generationConfirmed, setGenerationConfirmed] = useState(false);
  const [taskId, setTaskId] = useState(restored?.id ?? "");
  const [taskKind, setTaskKind] = useState<TaskKind | "">(restored?.kind ?? "");
  const [recovering, setRecovering] = useState(Boolean(restored));
  const [mayRetryGeneration, setMayRetryGeneration] = useState(false);
  const handled = useRef("");
  const checking = useRef(false);
  const selectedRecipe = recipes.find((item) => item.id === recipeId);
  const recipeManagers = [...new Set(recipes.filter((item) => item.id === recipeId).flatMap((item) => item.managers))];
  const selectedVariant = recipes.find((item) => item.id === recipeId && item.managers.includes(manager)) ?? selectedRecipe;
  const runtimeRole = selectedRecipe ? supportedRuntime(selectedRecipe.runtime) : "node";
  const runtimeCatalog = catalog.filter((item) => supportedRuntime(item.name) === runtimeRole);
  const runtimePackages = packages.filter((item) => supportedRuntime(item.name) === runtimeRole);
  const selectedRuntime = runtimeChoice.startsWith("catalog:")
    ? runtimeCatalog.find((item) => item.id === runtimeChoice.slice(8))
    : runtimePackages.find((item) => item.id === runtimeChoice);
  const selectedManager = recipeManagers.includes(manager) ? manager : "";
  const validName = validProjectName(name);
  const target = parent.trim() && name.trim() ? `${parent.replace(/[\\/]+$/, "")}${parent.includes("\\") ? "\\" : "/"}${name.trim()}` : "";
  const runtimeValue = selectedRuntime?.id ?? "";
  const recipeReadiness = selectedVariant ? [
    `Windows: ${selectedVariant.windows}`,
    `macOS: ${selectedVariant.macos}`,
    `Network: ${selectedVariant.network}`,
    `Hot reload: ${selectedVariant.hot_reload}`,
  ].join(" · ") : "";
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

  const tool: ComponentChoice | null = manager === "pnpm" ? selectedTool?.choice ?? null : null;
  const requests: CreateRequest | null = selectedRecipe && selectedManager && selectedRuntime && (manager !== "pnpm" || tool)
    ? { parent: parent.trim(), name: name.trim(), recipe: selectedRecipe.id, manager: selectedManager,
      runtime: { kind: runtimeChoice.startsWith("catalog:") ? "catalog" : "installed", id: runtimeValue }, tool }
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
    const projectId = reviewed.request.name;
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
          ? entry.label === `create project ${projectId}`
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
      setError(kind === "install" && !installed ? (`${result?.message || "The dependency task result is unavailable."} Check installed packages in the project before retrying.`) : "");
      setNotice(installed ? "Dependencies are installed. Open the project to start its services."
        : generated ? "Project source was generated. Install its dependencies to continue."
        : "The project is registered at the reviewed destination.");
      setStep("ready");
    } catch (err) {
      if (result) handled.current = result.id;
      setError(`Could not check the creation result: ${errorText(err)}`);
    } finally {
      checking.current = false;
      setBusy("");
    }
  }

  function clearPreview() { if (draftLocked) return; setPlan(null); if (step === "review") setStep("runtime"); }
  async function browseParent() {
    setBusy("browse"); setError("");
    try { const path = await api.pickProjectParent(); if (path) { setParent(path); clearPreview(); } }
    catch (err) { setError(errorText(err)); }
    finally { setBusy(""); }
  }
  async function review() {
    if (!enabled || !inventoryReady || !requests || !validName || !parent.trim()) return;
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
      clearPreview();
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
    if (!plan || !created || !activity.ready || busy || busyTask) return;
    const scope = created.scopes.find((item) => item.manager === selectedManager) ?? created.scopes[0];
    if (!scope) { setError("Project was created without a dependency scope. Open its configuration before installing."); return; }
    setBusy("install"); setError("");
    recordAttempt(plan, "install");
    setStep("progress");
    try {
      const task = await activity.startScopedInstall(created.id, scope.id);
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
    next(); setPlan(null); setStep("details"); setError(""); setNotice("");
  }

  const reviewBlocker = !enabled ? "Connect to the engine to review a starter."
    : !inventoryReady ? "Load the component inventory before reviewing the project."
    : !parent.trim() ? "Choose a parent folder."
    : !validName ? "Enter a valid project folder name."
    : !selectedRecipe ? "Choose a starter."
    : !selectedRuntime ? "Choose or record a runtime."
    : !selectedManager ? "Choose a package manager."
    : !requests ? "Choose an available executable for the selected package manager."
    : "";

  return <section className="create-project" aria-labelledby="create-project-heading">
    <div className="create-heading"><div><h2 id="create-project-heading">New project</h2>
      <p className="hint">Review the starter files before generating the project.</p></div></div>
    {showPostgresSetup && <PostgresSetup onManageComponents={onManageComponents} />}
    {step !== "ready" && <div className="create-review-stack">
      <section className="create-card" aria-labelledby="create-location-heading">
        <h3 id="create-location-heading">Location and starter</h3>
        <div className="field"><label htmlFor="create-parent">Parent folder</label><div className="create-path-row">
          <input id="create-parent" className="input mono" value={parent} disabled={draftLocked} onChange={(event) => edit(() => setParent(event.target.value))} placeholder="Choose an absolute folder path" />
          <button type="button" className="btn" aria-label="Browse for parent folder" disabled={!enabled || draftLocked} onClick={() => void browseParent()}>Browse…</button>
        </div></div>
        <div className="create-two-fields">
          <div className="field"><label htmlFor="create-name">Project folder name</label><input id="create-name" className="input" value={name} disabled={draftLocked} onChange={(event) => edit(() => setName(event.target.value))} autoComplete="off" aria-invalid={Boolean(name) && !validName} aria-describedby="create-name-help" />
            <span id="create-name-help" className="meta">Use 1–48 lowercase letters, numbers, or hyphens. Start with a letter. Device names and default are reserved.</span></div>
          <div className="field"><label htmlFor="create-recipe">Starter</label><select id="create-recipe" className="input" value={selectedRecipe?.id ?? ""} disabled={draftLocked || !recipes.length} onChange={(event) => edit(() => { setRecipeId(event.target.value); setManager(""); setRuntimeChoice(""); })}>
            {!recipes.length && <option value="">{starterCatalog.loading ? "Loading starters…" : "No starters available"}</option>}
            {[...new Map(recipes.map((recipe) => [recipe.id, recipe])).values()].map((recipe) => <option key={recipe.id} value={recipe.id}>{recipe.title}</option>)}
          </select></div>
        </div>
        {starterCatalog.error && <div className="notice" role="alert">
          <span>Could not load starters. {starterCatalog.error}</span>
          <button type="button" className="btn" disabled={!enabled || starterCatalog.loading} onClick={starterCatalog.refresh}>Retry starters</button>
        </div>}
        {selectedRecipe && <p className="meta">{recipeRuntimeLabel(selectedRecipe.runtime)} · recipe v{selectedRecipe.version} · {recipeReadiness}. Recipe target support describes recorded evidence, not a guarantee for this machine.</p>}
        {target && <p className="create-target"><span className="meta">Target</span><code className="mono">{target}</code></p>}
      </section>
      <section className="create-card" aria-labelledby="create-runtime-heading">
        <h3 id="create-runtime-heading">Runtime and package manager</h3>
        <div className="create-two-fields">
          <div className="field"><label htmlFor="create-runtime">{recipeRuntimeLabel(runtimeRole)} runtime</label><select id="create-runtime" className="input" value={runtimeChoice} disabled={draftLocked} onChange={(event) => edit(() => setRuntimeChoice(event.target.value))}>
            <option value="">Choose a recorded or managed runtime</option>
            {runtimePackages.map((item) => <option key={item.id} value={item.id}>{item.source === "managed" ? "Installed" : "Existing"} · {item.version} · {item.path}</option>)}
            {runtimeCatalog.map((item) => <option key={item.id} value={`catalog:${item.id}`}>Managed · {item.version} · {item.target}</option>)}
          </select></div>
          <div className="field"><label htmlFor="create-manager">Package manager</label><select id="create-manager" className="input" value={manager} disabled={draftLocked} onChange={(event) => edit(() => setManager(event.target.value))}>
            <option value="">Choose package manager</option>{recipeManagers.map((item) => <option key={item} value={item}>{item}{item === "pnpm" ? " · 12.16.1 pinned" : ""}</option>)}
          </select></div>
        </div>
        {inventoryReady && selectedRecipe && !runtimePackages.length && !runtimeCatalog.length &&
          <p className="hint">Record an existing {recipeRuntimeLabel(runtimeRole)} runtime below to use this starter.</p>}
        {selectedRuntime && <p className="meta">Selected {selectedRuntime.version} · {selectedRuntime.target}</p>}
        {manager === "pnpm" && (managerOptions.length ? <div className="field">
          <label htmlFor="create-tool">pnpm 12.16.1 executable</label>
          <select id="create-tool" className="input" value={selectedTool?.key ?? ""} disabled={draftLocked}
            onChange={(event) => edit(() => setToolChoice(event.target.value))}>
            {managerOptions.map((item) => <option key={item.key} value={item.key}>{item.label}</option>)}
          </select>
        </div> : <p className="hint">pnpm 12.16.1 is required for this starter. No compatible executable is recorded or published for this machine.</p>)}
        <details className="create-existing"><summary>Record an existing runtime executable</summary><div className="field"><label htmlFor="create-existing-path">Absolute executable path</label><input id="create-existing-path" className="input mono" value={existingPath} disabled={draftLocked} onChange={(event) => edit(() => setExistingPath(event.target.value))} placeholder="Path to the runtime executable" /></div>
          <button type="button" className="btn" disabled={!enabled || !existingPath.trim() || draftLocked} onClick={() => void recordExisting()}>{busy === "existing" ? "Recording…" : "Record existing runtime"}</button></details>
      </section>
      <section className="create-card" aria-labelledby="create-review-heading">
        <h3 id="create-review-heading">Review and generate</h3>
        {plan ? <>
          <p className="meta">Stackyard checks the destination again before creating files.</p>
          <h4>Files to create</h4><ul className="create-list">{plan.files.map((file) => <li key={file}><code className="mono">{file}</code></li>)}</ul>
          <h4>Downloads</h4>{planDownloads.length ? <>
            <p className="hint">Generation needs network access for the listed components if they are still missing.</p>
            <ul className="create-list">{planDownloads.map((item) => <li key={item.id}>{item.name} {item.version} · {item.target}</li>)}</ul>
          </> : <p className="meta">No runtime downloads in this plan.</p>}
          <h4>Commands (argument arrays)</h4><div className="create-commands"><p><strong>Install</strong><code className="mono">{JSON.stringify(plan.install_command)}</code></p><p><strong>Launch</strong><code className="mono">{JSON.stringify(plan.launch_command)}</code></p></div>
          {plan.notes.map((item, index) => <p className="hint" key={index}>{item}</p>)}
        </> : <p className="hint">{reviewBlocker || "Review the project to see its exact files and commands."}</p>}
        <div className="row create-actions">
          {step === "review" ? <><button type="button" className="btn" disabled={draftLocked} onClick={() => setStep("runtime")}>Back to edit</button><button type="button" className="btn primary" disabled={!enabled || !plan || draftLocked} onClick={() => void generate()}>{busy === "generate" ? "Starting…" : "Generate project"}</button></>
            : <button type="button" className="btn primary" disabled={Boolean(reviewBlocker) || draftLocked} onClick={() => void review()}>{busy === "plan" ? "Preparing review…" : "Review project"}</button>}
        </div>
      </section>
    </div>}
    {step === "progress" && <section className="create-card" aria-live="polite"><h3>{taskKind === "generate" ? "Generating source" : "Installing dependencies"}</h3>
      {running ? <><p className="meta"><span className="mono">{running.id}</span> · {running.state}</p><p>{running.message}</p></>
        : <p role="status">{busy === "generate" || busy === "install" ? "Submitting the task…"
          : !activity.ready ? "Waiting for the engine to report activity…" : busy || recovering ? "Checking the project and task result…" : "Task status unavailable."}</p>}
      {busyTask && running && <button type="button" className="btn" disabled={!enabled || running.cancelling} onClick={() => void activity.cancel(running.id)}>{running.cancelling ? "Cancelling…" : "Cancel task"}</button>}
      {!busyTask && !busy && !recovering && plan && taskKind && <>
        {mayRetryGeneration
          ? <button type="button" className="btn" disabled={!activity.ready} onClick={() => void generate()}>Retry generation</button>
          : <button type="button" className="btn" disabled={!activity.ready} onClick={() => setRecovering(true)}>Check creation status</button>}
        <button type="button" className="btn" onClick={() => edit(() => {})}>Edit project details</button>
      </>}
      {error && <p role="alert" className="action-error">{error}</p>}
      {activity.error && <div className="notice" role="alert">
        <span>Could not refresh the task. {activity.error}</span>
        <button type="button" className="btn" disabled={!enabled} onClick={activity.refresh}>Retry task status</button>
      </div>}
      {taskId && <button type="button" className="btn ghost" onClick={onActivity}>View activity</button>}
    </section>}
    {step === "ready" && created && <section className="create-card" aria-labelledby="create-ready-heading">
      <h3 id="create-ready-heading">{created.name} {generationConfirmed ? "was created" : "is registered"}</h3>
      {notice && <p role="status">{notice}</p>}
      <p className="path mono">{created.root}</p>
      {!dependenciesInstalled && taskKind !== "install" && <p className="hint">Dependencies missing from the package manager’s cache may need to be downloaded.</p>}
      {error && <p role="alert" className="action-error">{error}</p>}
      <div className="row create-actions">
        {!dependenciesInstalled && taskKind !== "install" && <button type="button" className="btn primary" disabled={!activity.ready || draftLocked}
          onClick={() => void installDependencies()}>{busy === "install" ? "Starting…" : "Install dependencies"}</button>}
        <button type="button" className={dependenciesInstalled ? "btn primary" : "btn"}
          disabled={draftLocked} onClick={() => onOpenProject(created.id)}>Open project</button>
        <button type="button" className="btn" disabled={draftLocked}
          onClick={() => onOpenProject(created.id, "Databases")}>Set up a database</button>
        <button type="button" className="btn" disabled={draftLocked} onClick={() => edit(() => setName(""))}>Create another</button>
      </div>
    </section>}
    {error && step !== "progress" && step !== "ready" && <p role="alert" className="action-error create-error">{error}</p>}
    {notice && step !== "ready" && <p role="status" className="hint">{notice}</p>}
  </section>;
}
