import { useCallback, useEffect, useRef, useState } from "react";
import { api, type Installed, type Project } from "../api";
import { ConfirmAction } from "../ConfirmAction";
import { useAction } from "../useAction";
import { useResource } from "../useResource";
import type { ActivityController } from "./Activity";
import "./project-packages.css";

export function ProjectPackages({ project, packages, packagesReady, enabled, onProject, activity, onActivity, onManageComponents, scopeTarget, onScope, showTools, recoveredInstall, onInstallRetried }: {
  project: Project; packages: Installed[]; packagesReady: boolean; enabled: boolean; onProject: (project: Project) => void;
  activity: ActivityController; onActivity: (id?: string) => void; onManageComponents: (role?: string) => void;
  scopeTarget?: string;
  showTools: boolean;
  onScope: (scopeId: string) => void;
  recoveredInstall?: { id: string; scopeId?: string };
  onInstallRetried: () => void;
}) {
  const scopeId = scopeTarget ?? project.scopes[0]?.id ?? "";
  const [directory, setDirectory] = useState("");
  const [packageName, setPackageName] = useState("");
  const [adding, setAdding] = useState(false);
  const [selectedKey, setSelectedKey] = useState("");
  const addButton = useRef<HTMLButtonElement>(null);
  const addInput = useRef<HTMLInputElement>(null);
  const toolsPanel = useRef<HTMLDetailsElement>(null);
  const { states, run } = useAction();
  const scope = project.scopes.find((item) => item.id === scopeId);
  const targetDirectory = scope ? "" : directory.trim();
  const loadOverview = useCallback(() => api.dependencyOverview(project.id, targetDirectory, scope?.id),
    [project.id, targetDirectory, scope?.id]);
  const overview = useResource(loadOverview, { enabled });
  const busy = activity.dependencyBusy(project.id);
  const recent = activity.dependencyEntry(project.id);
  const task = recent?.scopeId && recent.scopeId !== scope?.id ? undefined : recent;
  const recovered = recoveredInstall && activity.entries.find((item) => item.id === recoveredInstall.id);
  const unknownInstall = Boolean(recoveredInstall && activity.ready && (!recovered || ["unavailable", "interrupted"].includes(recovered.state))
    && !task?.label.startsWith("deps install ") && (recoveredInstall.scopeId === undefined || recoveredInstall.scopeId === scopeId));
  const running = task?.state === "running";
  const installing = task?.label.startsWith("deps install ");
  const operationLabel = installing ? "Dependency installation" : "Package operation";
  const needsFullOutput = task && !running && task.message.startsWith("…") && task.output === undefined;
  const recoveringFrom = overview.error ? undefined : overview.value?.recovery_lockfile;
  const runtimeMissing = Boolean(scope && (!scope.selections.some((item) => item.role === scope.runtime)
    || project.services.some((service) => service.scopeId === scope.id && service.runtimeBlocker)));
  const actionDisabled = runtimeMissing || !activity.ready || !enabled || busy || !overview.value || !!overview.error || states.dependency?.pending;
  useEffect(() => {
    if (enabled && task && needsFullOutput && !task.loadingOutput && !task.error) {
      void activity.loadOutput(task.id);
    }
  }, [activity, enabled, needsFullOutput, task]);
  useEffect(() => {
    if (task && task.state !== "running" && !task.label.startsWith("deps list ")) overview.refresh();
  }, [task?.id, task?.state, task?.label, overview.refresh]);
  const manager = overview.value?.manager;
  const declarations = overview.error ? undefined : overview.value?.packages;
  const showGroups = new Set(declarations?.map((item) => item.group)).size > 1;
  const packageKey = ({ name, group }: { name: string; group: string }) => JSON.stringify([scopeId, targetDirectory, name, group]);
  const selected = declarations?.find((item) => packageKey(item) === selectedKey);
  useEffect(() => {
    if ((showTools || runtimeMissing) && toolsPanel.current) toolsPanel.current.open = true;
  }, [showTools, runtimeMissing]);
  useEffect(() => {
    if (adding) addInput.current?.focus();
  }, [adding]);
  const supportsPackages = Boolean(manager && ["npm", "pnpm", "pip", "uv", "composer"].includes(manager));
  function validPackage(name: string) {
    return /^[!-~]{1,200}$/.test(name) && !name.startsWith("-") && !/["']/.test(name);
  }
  function startDependency(action: string, name = "") {
    return run("dependency", async () => {
      const entry = await activity.startDependency({
        projectId: project.id, action, packageName: name, scope: targetDirectory, scopeId: scope?.id,
      });
      if (!entry) return;
      if (action === "install") onInstallRetried();
      if (action === "add") {
        setAdding(false);
        setPackageName("");
        addButton.current?.focus();
      }
    });
  }

  const canEdit = supportsPackages && !actionDisabled;
  const canEditSelection = canEdit && Boolean(selected && validPackage(selected.name));

  return (
    <section className="project-packages" aria-labelledby="project-packages-heading">
      <header className="packages-heading">
        <h2 id="project-packages-heading" data-workspace-heading tabIndex={-1}>Packages</h2>
        <p>{project.name}</p>
      </header>

      <div className="packages-context">
        {project.scopes.length ? <div className="field">
          <label htmlFor="scope-choice">Dependency scope</label>
          <select id="scope-choice" className="input" disabled={busy} value={scope?.id ?? ""} onChange={(event) => onScope(event.target.value)}>
            <option value="">Workspace directory</option>
            {project.scopes.map((item) => <option key={item.id} value={item.id}>{item.id} · {item.manager || item.runtime}</option>)}
          </select>
        </div> : null}
        {!scope ? <div className="field">
          <label htmlFor="dep-scope">Workspace directory</label>
          <input id="dep-scope" className="input" disabled={busy} value={directory} onChange={(event) => setDirectory(event.target.value)}
            placeholder="Empty uses the project root" />
        </div> : null}
        {overview.value && !overview.error && <div className="packages-source">
          <span>{[manager, ...overview.value.inputs].join(" · ")}</span>
          <details>
            <summary>Working directory</summary>
            <p className="path mono">{overview.value.directory}</p>
          </details>
        </div>}
      </div>

      {scope && <details ref={toolsPanel} className="packages-options">
        <summary>Runtime and package manager</summary>
        <div className="packages-tools">
          {[scope.runtime, ...(["pnpm", "uv", "composer"].includes(scope.manager) ? [scope.manager] : [])].map((role) => {
            const key = `select:${scope.id}:${role}`;
            const choices = packages.filter((item) => item.name === role);
            const selected = scope.selections.find((item) => item.role === role);
            const scopeRunning = project.services.some((service) => service.scopeId === scope.id
              && ["starting", "running", "stopping", "orphaned"].includes(service.state));
            return <div key={key} className="field">
              <label htmlFor={key}>{role} {role === scope.runtime ? "runtime" : "tool"}</label>
              <select id={key} className="input" value={selected?.packageId ?? ""} disabled={!enabled || !packagesReady || busy || states[key]?.pending || !choices.length || scopeRunning}
                onChange={(event) => {
                  const id = event.target.value;
                  if (id) void run(key, async () => onProject(await api.selectScopePackage(project.id, scope.id, id)));
                }}>
                <option value="">{!packagesReady ? "Inventory unavailable" : choices.length ? `Choose ${role}` : `No ${role} recorded`}</option>
                {choices.map((item) => <option key={item.id} value={item.id}>{item.version} · {item.source}</option>)}
              </select>
              {scopeRunning && <p className="hint">Stop this scope’s services before changing its selection.</p>}
              {selected && <p className="hint">{selected.origin === "scope" ? "Selected for this scope" : `Inherited from ${selected.origin === "global" ? "the global default" : "the project"}`}</p>}
              {packagesReady && !choices.length && <p className="hint">Record {role} in <button type="button" className="btn ghost" onClick={() => onManageComponents(role)}>Components</button>.</p>}
              {states[key]?.error && <p role="alert" className="action-error">{states[key].error}</p>}
            </div>;
          })}
        </div>
      </details>}

      <div className="packages-toolbar">
        <div className="row" role="group" aria-label="Package actions">
          <button ref={addButton} type="button" className="btn" disabled={!canEdit} aria-expanded={adding}
            aria-controls="add-project-package" onClick={() => setAdding((value) => !value)}>Add package…</button>
          <button type="button" className="btn" disabled={!canEditSelection}
            onClick={() => selected && void startDependency("update", selected.name)}>Update</button>
          {selected ? <ConfirmAction key={selectedKey} label="Remove…" confirmLabel={`Remove ${selected.name}`}
            disabled={!canEditSelection} consequence={manager === "pip"
              ? `Remove ${selected.name} from this environment. Edit requirements.txt to remove its declaration.`
              : `Remove ${selected.name} from the selected scope. The manager may update dependency files and run package scripts.`}
            onConfirm={() => void startDependency("remove", selected.name)} /> :
            <button type="button" className="btn" disabled>Remove…</button>}
        </div>
        {unknownInstall ? <ConfirmAction label="Run dependency install" confirmLabel="Confirm install"
          disabled={actionDisabled} consequence={`This runs ${manager || "the package manager"} again in the selected scope.`}
          onConfirm={() => void startDependency("install")} /> :
          <button type="button" className="btn primary" disabled={actionDisabled} onClick={() => void startDependency("install")}>
            {task?.state === "failed" && installing ? "Retry dependency install" : "Install dependencies"}
          </button>}
      </div>
      <form className="packages-add" id="add-project-package" hidden={!adding} onSubmit={(event) => {
        event.preventDefault();
        if (canEdit && validPackage(packageName.trim())) void startDependency("add", packageName.trim());
      }} onKeyDown={(event) => {
        if (event.key === "Escape") { setAdding(false); addButton.current?.focus(); }
      }}>
        <label className="field">Package name
          <input ref={addInput} className="input" value={packageName} disabled={busy}
            onChange={(event) => setPackageName(event.target.value)} />
        </label>
        <button type="submit" className="btn" disabled={!canEdit || !validPackage(packageName.trim())}>Add</button>
        <button type="button" className="btn ghost" onClick={() => { setAdding(false); addButton.current?.focus(); }}>Cancel</button>
      </form>

      {runtimeMissing && <p className="hint">Choose a working {scope?.runtime} runtime to manage this scope’s packages.</p>}
      {unknownInstall && <p className="hint" role="status">Project saved. Installation status unknown.</p>}
      {overview.loading && !overview.value && <p className="hint" role="status">Reading declared packages…</p>}
      {!enabled && <p className="hint">Connect to the engine to read declared packages.</p>}
      {overview.error && <div className="notice" role="alert">
        <span>Could not read declared packages. {overview.error}</span>
        <button type="button" className="btn" disabled={!enabled || overview.loading} onClick={overview.refresh}>Retry</button>
      </div>}

      {declarations && <table className="packages-table">
        <caption>Declared packages</caption>
        <colgroup><col /><col className="package-requirement" />{showGroups && <col className="package-group" />}</colgroup>
        <thead><tr><th scope="col">Package</th><th scope="col">Requirement</th>{showGroups && <th scope="col">Group</th>}</tr></thead>
        <tbody>
          {declarations.length === 0 && <tr><td colSpan={showGroups ? 3 : 2}>No direct packages declared.</td></tr>}
          {declarations.map((item, index) => {
            const key = packageKey(item);
            return <tr key={JSON.stringify([key, index])} className={selected === item ? "selected" : undefined}>
              <th scope="row"><label className="package-choice">
                <input type="radio" name="project-package" checked={selected === item} disabled={!supportsPackages || !validPackage(item.name)} onChange={() => setSelectedKey(key)} />
                <span>{item.name}</span>
              </label></th>
              <td className="mono">{item.requirement || "—"}</td>
              {showGroups && <td>{item.group || "—"}</td>}
            </tr>;
          })}
        </tbody>
      </table>}

      {manager === "pip" && <p className="hint">Add, Update and Remove change the Python environment. Edit requirements.txt to change declarations.</p>}
      {busy && !task && <p role="status" className="hint">Starting package operation…</p>}
      {running && activity.error && <div className="notice" role="alert">
        <span>Could not refresh activity.</span>
        <button type="button" className="btn" onClick={activity.refresh}>Refresh status</button>
      </div>}
      {task && <section className="packages-task" aria-label="Latest package operation">
        <div className="row">
          <p role="status" className={task.state === "failed" ? "action-error" : "hint"}>
            {operationLabel} · {task.cancelling ? "cancelling" : task.state}
          </p>
          <button type="button" className="btn ghost" onClick={() => onActivity(task.id)}>View activity</button>
          {running && <button type="button" className="btn" disabled={!enabled || task.cancelling}
            onClick={() => void activity.cancel(task.id)}>Cancel task</button>}
        </div>
        {task.error && <p role="alert" className="action-error">{task.error}</p>}
        {(task.output || task.message) && <details open={task.state === "failed" ? true : undefined}>
          <summary>Command output</summary>
          {task.loadingOutput ? <p className="hint" role="status">Loading full output…</p> :
            <pre className="output" tabIndex={0}>{task.output ?? task.message}</pre>}
          {needsFullOutput && task.error && <button type="button" className="btn" disabled={!enabled}
            onClick={() => void activity.loadOutput(task.id)}>Retry output</button>}
        </details>}
      </section>}
      {states.dependency?.error && task?.state !== "request failed" &&
        <p role="alert" className="action-error">{states.dependency.error}</p>}

      {recoveringFrom && <details className="packages-options">
        <summary>Lockfile recovery</summary>
        <p className="hint">Recover with <span className="mono">{recoveringFrom}</span>.</p>
        <ConfirmAction label="Recover from lockfile" confirmLabel="Confirm dependency recovery" disabled={actionDisabled}
          consequence="Recovery can replace installed packages and run project scripts. Previous script effects can persist."
          onConfirm={() => void startDependency("recover")} />
      </details>}
    </section>
  );
}
