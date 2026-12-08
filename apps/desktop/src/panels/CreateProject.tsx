import { useEffect, useRef, useState } from "react";
import { api, errorText, type CatalogItem, type Installed, type CreatePlan, type CreateRequest, type ComponentChoice } from "../api";
import { recalled, remember } from "../preferences";
import { useResource } from "../useResource";
import type { CreationAttempt, CreationResult } from "../creation";
import type { ActivityController } from "./Activity";
import "./create-project.css";

type Props = {
  enabled: boolean;
  packages: Installed[];
  catalog: CatalogItem[];
  inventoryReady: boolean;
  ready: boolean;
  onPackagesChanged: () => void;
  onSubmit: (plan: CreatePlan) => void;
};

const supportedRuntime = (runtime: string) => runtime.toLowerCase().includes("node") ? "node" : runtime.toLowerCase();
const recipeRuntimeLabel = (runtime: string) => supportedRuntime(runtime) === "node" ? "Node.js" : "Python";
const starterDetails: Record<string, string> = {
  "node-http": "A small HTTP server in JavaScript.",
  "next-app": "A React app with the Next.js App Router.",
  "flask-app": "A lightweight Python web app.",
  "fastapi-app": "A Python API with interactive docs.",
};

export function CreateProject({ enabled, packages, catalog, inventoryReady, ready, onPackagesChanged, onSubmit }: Props) {
  const starterCatalog = useResource(api.recipes, { enabled });
  const recipes = starterCatalog.error ? [] : starterCatalog.value ?? [];
  const [recipeId, setRecipeId] = useState("");
  const [parent, setParent] = useState(() => recalled("create-parent") ?? "");
  const [name, setName] = useState("");
  const [manager, setManager] = useState("");
  const [runtimeChoice, setRuntimeChoice] = useState("");
  const [toolChoice, setToolChoice] = useState("");
  const [existingPath, setExistingPath] = useState("");
  const [plan, setPlan] = useState<CreatePlan | null>(null);
  const [step, setStep] = useState<"details" | "review">("details");
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const stageHeading = useRef<HTMLHeadingElement>(null);
  const draftLocked = Boolean(busy);

  useEffect(() => { stageHeading.current?.focus(); }, [step]);
  useEffect(() => {
    const starters = starterCatalog.value;
    if (starters?.length) setRecipeId((id) => starters.some((recipe) => recipe.id === id) ? id : starters[0].id);
  }, [starterCatalog.value]);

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
  const managerOptions = [
    ...packages.filter((item) => item.name === "pnpm" && item.version.replace(/^v/, "") === "12.16.1")
      .map((item) => ({ key: `installed:${item.id}`, choice: { kind: "installed", id: item.id } as const, label: `Recorded · ${item.version} · ${item.source}` })),
    ...catalog.filter((item) => item.name === "pnpm" && item.version === "12.16.1")
      .map((item) => ({ key: `catalog:${item.id}`, choice: { kind: "catalog", id: item.id } as const, label: `Managed · ${item.version} · ${item.target}` })),
  ];
  const selectedTool = managerOptions.find((item) => item.key === toolChoice) ?? managerOptions[0];
  const planDownloads = plan?.downloads ?? [];
  const tool: ComponentChoice | null = selectedManager === "pnpm" ? selectedTool?.choice ?? null : null;
  const requests: CreateRequest | null = selectedRecipe && selectedManager && selectedRuntime && (selectedManager !== "pnpm" || tool)
    ? { parent: parent.trim(), name: name.trim(), recipe: selectedRecipe.id, manager: selectedManager,
      runtime: { kind: downloadRuntime ? "catalog" : "installed", id: selectedRuntime.id }, tool }
    : null;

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
  function edit(next: () => void) {
    if (draftLocked) return;
    next();
    setPlan(null);
    setError("");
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
        <h2 id="project-setup" ref={stageHeading} tabIndex={-1}>Project setup</h2>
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
      <aside className="create-sidebar" aria-label="Runtime downloads">
        <h3>Runtime downloads</h3>
        {planDownloads.length ? <ul className="create-packages">
          {planDownloads.map((item) => <li key={item.id}><strong>{item.name}</strong><span className="mono">{item.version}</span></li>)}
        </ul> : <p className="hint">Uses the selected local runtime and tools.</p>}
        {plan.virtual_environment && <p className="hint">Creation sets up a Python environment in <code className="mono">{plan.virtual_environment}</code> inside the project.</p>}
        <p className="hint">You’ll see the packages declared by the starter before installing them.</p>
      </aside>
      <footer className="row create-review-actions">
        <button type="button" className="btn" disabled={draftLocked} onClick={() => setStep("details")}>Back</button>
        <button type="button" className="btn primary" disabled={!enabled || !ready || draftLocked}
          onClick={() => { remember("create-parent", plan.request.parent); onSubmit(plan); }}>Create project</button>
      </footer>
    </section>}
  </section>;
}

export function CreationProgress({ attempt, result, activity, onActivity, onRetry, onCheck }: {
  attempt: CreationAttempt;
  result: CreationResult | undefined;
  activity: ActivityController;
  onActivity: (id: string) => void;
  onRetry: () => void;
  onCheck: () => void;
}) {
  const task = activity.entries.find((item) => item.id === attempt.id);
  const running = task?.state === "running";
  const progress = result?.pending ? "Submitting the task…"
    : running ? "Creating project…" : result?.error ? "Creation needs attention."
    : activity.ready ? "Checking the project…" : "Waiting for the engine…";
  return <section className="create-project" aria-labelledby="create-progress-heading">
    <div className="create-sheet"><div className="create-main">
      <h2 id="create-progress-heading" tabIndex={-1}>{attempt.plan.request.name}</h2>
      <p className="path mono">{attempt.plan.target}</p>
      <p role="status">{progress}</p>
      {result?.error && !running && <p className="action-error" role="alert">{result.error}</p>}
      {(task?.output || task?.message) && <pre className="output create-output" tabIndex={0}>{task.output ?? task.message}</pre>}
      <div className="row">
        {running && <button type="button" className="btn" disabled={!activity.enabled || task.cancelling}
          onClick={() => void activity.cancel(task.id)}>{task.cancelling ? "Cancelling…" : "Cancel creation"}</button>}
        {result?.canRetry && !running && <button type="button" className="btn primary" disabled={!activity.ready || result.pending}
          onClick={onRetry}>Retry creation</button>}
        {result?.error && !result.canRetry && !running && <button type="button" className="btn"
          disabled={!activity.ready} onClick={onCheck}>Check project status</button>}
        {attempt.id && <button type="button" className="btn" onClick={() => onActivity(attempt.id)}>View activity</button>}
        {activity.error && <button type="button" className="btn" onClick={activity.refresh}>Refresh activity</button>}
      </div>
    </div></div>
  </section>;
}
