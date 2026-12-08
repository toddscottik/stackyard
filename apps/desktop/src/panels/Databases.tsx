import { useState } from "react";
import { api, type CatalogItem, type Installed, type Databases, type DbCreatePlan, type Project } from "../api";
import { useAction } from "../useAction";
import { ConfirmAction } from "../ConfirmAction";
import { PostgresSetup } from "./PostgresSetup";
import "./databases.css";

export function databaseEngineName(engine: string) {
  return engine === "mysql" ? "MySQL" : "PostgreSQL";
}

export function databasePort(input: string, maximum = 65535) {
  const port = Number(input);
  return /^\d+$/.test(input) && port >= 1024 && port <= maximum ? port : null;
}

export function DatabasesScreen({
  databases, packages, catalog, projects, desktop, inventoryReady, onDatabases, onInstall, onActivity, onRefresh,
  showPostgresSetup, onManageComponents, installOperation, onCreated,
}: {
  databases: Databases | null;
  packages: Installed[];
  catalog: CatalogItem[];
  projects: Project[];
  desktop: boolean;
  inventoryReady: boolean;
  onDatabases: (view: Databases) => void;
  onInstall: (item: CatalogItem) => Promise<void>;
  onActivity: (id: string) => void;
  onCreated: (id: string) => void;
  installOperation: (packageId: string) => string | undefined;
  onRefresh: () => void;
  showPostgresSetup: boolean;
  onManageComponents: (role?: string) => void;
}) {
  const { states, run } = useAction();
  const [packageId, setPackageId] = useState("");
  const [postgresHelp, setPostgresHelp] = useState(false);
  const [port, setPort] = useState("");
  const [plan, setPlan] = useState<DbCreatePlan | null>(null);
  const [result, setResult] = useState("");
  const operationId = plan ? installOperation(plan.packageId) : undefined;
  const instances = databases?.instances ?? [];
  const running = instances.filter((instance) => instance.state === "running").length;
  const isServer = (item: CatalogItem) => item.kind === "server" && ["mysql", "postgres"].includes(item.name);
  const installed = packages.filter(isServer);
  const downloadable = catalog.filter(isServer).filter((item) => !installed.some((pkg) => pkg.id === item.id));
  const pending = !!states.review?.pending || !!states.change?.pending;
  const disabled = !desktop || !databases || pending;
  const requestedPort = port.trim() === "" || port.trim() === "0" ? 0 : databasePort(port.trim(), 65534);

  function change(action: () => Promise<Databases>) {
    void run("change", async () => {
      setResult("");
      try {
        const view = await action();
        onDatabases(view);
        setResult(view.message);
      } finally {
        onRefresh();
      }
    });
  }

  return <>
    <p className="finding">{databases
      ? `${running} of ${instances.length} managed instances running.`
      : "Database status appears when this window can reach the engine."}</p>
    <div className="pair database-layout">
      <section className="pane" aria-labelledby="database-instances">
        <h2 id="database-instances">Managed instances</h2>
        {databases && instances.length === 0 && <p className="empty">Create a MySQL or PostgreSQL instance to connect a project.</p>}
        <ul className="slips">
          {instances.map((instance) => {
            const pkg = installed.find((item) => item.id === instance.packageId);
            const owners = [...new Set(databases?.bindings.filter((binding) => binding.instanceId === instance.id
              || (binding.external && binding.engine === instance.engine && binding.port === instance.port
                && (binding.host === "127.0.0.1" || binding.host === "localhost")))
              .map((binding) => binding.projectId))];
            const ownerNames = owners.map((id) => projects.find((project) => project.id === id)?.name ?? id);
            return <li key={instance.id} className="database-entry">
              <div className="database-entry-heading">
                <strong>{databaseEngineName(instance.engine)}{pkg && ` ${pkg.version}`}</strong>
                <span className={instance.state === "running" ? "pill pos" : "pill"}>{instance.state}</span>
              </div>
              <p className="hint mono">127.0.0.1:{instance.port}</p>
              <p className="hint">Data <span className="mono">{instance.dataDir}</span></p>
              {instance.packageId && !pkg && <p className="hint">Server package <span className="mono">{instance.packageId}</span></p>}
              <p className="hint">{ownerNames.length ? `Used by ${ownerNames.join(", ")}.` : "No projects connected."}</p>
              <div className="row">
                {instance.state !== "running" && instance.state !== "orphaned" ? (
                  <button type="button" className="btn" disabled={disabled}
                    aria-label={`Start ${instance.id}`} onClick={() => change(() => api.startDatabase(instance.id))}>
                    {instance.state === "failed" ? "Retry start" : "Start"}
                  </button>
                ) : <ConfirmAction label={`Stop ${instance.id}`} confirmLabel="Confirm stop" disabled={disabled}
                  consequence={`Stopping 127.0.0.1:${instance.port} disconnects ${ownerNames.length ? ownerNames.join(", ") : "active clients"} until the instance starts again. Its data stays on disk.`}
                  onConfirm={() => change(() => api.stopDatabase(instance.id))} />}
              </div>
            </li>;
          })}
        </ul>
        <p className="hint">Open a project’s Databases tab to create a database or manage its connections.</p>
      </section>
      <section className="pane" aria-labelledby="database-create">
        <h2 id="database-create">Create instance</h2>
        {inventoryReady && installed.length + downloadable.length === 0 && <p className="empty">
          No MySQL or PostgreSQL server packages are available here.
        </p>}
        {inventoryReady && installed.length + downloadable.length === 0 && <button type="button" className="btn"
          onClick={() => onManageComponents("mysql")}>Record an existing server</button>}
        {showPostgresSetup && <button type="button" className="btn" aria-expanded={postgresHelp}
          onClick={() => setPostgresHelp((value) => !value)}>Set up PostgreSQL</button>}
        {showPostgresSetup && postgresHelp && <PostgresSetup onManageComponents={() => onManageComponents("postgres")} open />}
        {inventoryReady && installed.length + downloadable.length > 0 && <form onSubmit={(event) => {
          event.preventDefault();
          if (disabled || !packageId || requestedPort === null) return;
          void run("review", async () => {
            setResult("");
            setPlan(null);
            setPlan(await api.planDatabase(packageId, requestedPort));
          });
        }}>
          <fieldset className="database-fields" disabled={disabled}>
            <div className="field">
              <label htmlFor="database-package">Server package</label>
              <select id="database-package" className="input" value={packageId} onChange={(event) => {
                setPackageId(event.target.value);
                setPlan(null);
              }}>
                <option value="">Choose a server package</option>
                {installed.length > 0 && <optgroup label="Installed">
                  {installed.map((item) => <option key={item.id} value={item.id}>{databaseEngineName(item.name)} {item.version} · {item.source}</option>)}
                </optgroup>}
                {downloadable.length > 0 && <optgroup label="Catalog downloads">
                  {downloadable.map((item) => <option key={item.id} value={item.id}>{databaseEngineName(item.name)} {item.version}</option>)}
                </optgroup>}
              </select>
            </div>
            <div className="field">
              <label htmlFor="database-port">Loopback port</label>
              <input id="database-port" className="input" inputMode="numeric" value={port}
                placeholder="Automatic" aria-invalid={requestedPort === null} onChange={(event) => {
                  setPort(event.target.value);
                  setPlan(null);
                }} />
              <p className="hint">Leave empty for an automatic port or enter <span className="mono">1024–65534</span>.</p>
            </div>
            <button type="submit" className="btn" disabled={!packageId || requestedPort === null}>Review instance</button>
          </fieldset>
        </form>}
        {plan && <div className="database-review">
          <h3>Review instance</h3>
          <dl>
            <dt>Server</dt><dd>{databaseEngineName(plan.engine)} {plan.version} · {plan.target}</dd>
            <dt>Package</dt><dd>{plan.requiresDownload ? "Download and verify from the bundled catalog" : "Use the installed package"}</dd>
            <dt>Endpoint</dt><dd className="mono">127.0.0.1:{plan.port}</dd>
            <dt>Data directory</dt><dd className="mono">{plan.dataDir}</dd>
          </dl>
          <div className="row">
            <button type="button" className="btn primary" disabled={disabled} onClick={() => change(async () => {
              if (plan.requiresDownload && !installed.some((item) => item.id === plan.packageId)) {
                const item = downloadable.find((entry) => entry.id === plan.packageId);
                if (!item) throw new Error("The reviewed server package is unavailable. Review the instance again.");
                await onInstall(item);
              }
              const view = await api.createDatabase(plan);
              setPlan(null);
              const created = view.instances.find((instance) => !instances.some((before) => before.id === instance.id));
              if (created) onCreated(created.id);
              return view;
            })}>{plan.requiresDownload ? "Download and create" : "Create and start"}</button>
            <button type="button" className="btn ghost" disabled={pending} onClick={() => setPlan(null)}>Cancel</button>
            {plan.requiresDownload && operationId && <button type="button" className="btn ghost" onClick={() => onActivity(operationId)}>View activity</button>}
          </div>
        </div>}
      </section>
    </div>
    {pending && <p className="hint" role="status">{states.review?.pending ? "Reviewing instance…" : "Updating database instances…"}</p>}
    {result && <p className="hint" role="status">{result}</p>}
    {states.review?.error && <p className="error" role="alert">{states.review.error}</p>}
    {states.change?.error && <p className="error" role="alert">{states.change.error}</p>}
  </>;
}
