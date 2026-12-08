import { Fragment, useEffect, useRef, useState } from "react";
import { api, type CatalogItem, type Installed, type Databases, type DbCreatePlan, type DbInstance, type Project } from "../api";
import { useAction } from "../useAction";
import { ConfirmationDialog } from "../ConfirmationDialog";
import { PostgresSetup } from "./PostgresSetup";
import "./databases.css";

export function databaseEngineName(engine: string) {
  return engine === "mysql" ? "MySQL" : "PostgreSQL";
}

export function databasePort(input: string, maximum = 65535) {
  const port = Number(input);
  return /^\d+$/.test(input) && port >= 1024 && port <= maximum ? port : null;
}

function instanceOwners(instance: DbInstance, bindings: Databases["bindings"], projects: Project[]) {
  const ids = new Set(bindings.filter((binding) => binding.instanceId === instance.id
    || (binding.external && binding.engine === instance.engine && binding.port === instance.port
      && (binding.host === "127.0.0.1" || binding.host === "localhost"))).map((binding) => binding.projectId));
  return [...ids].map((id) => projects.find((project) => project.id === id)?.name ?? id);
}

function focusHeading(id: string) {
  requestAnimationFrame(() => {
    const heading = document.getElementById(id);
    if (heading?.getClientRects().length) heading.focus();
  });
}

type Props = {
  databases: Databases | null;
  packages: Installed[];
  catalog: CatalogItem[];
  projects: Project[];
  desktop: boolean;
  inventoryReady: boolean;
  setup: boolean;
  onOpenSetup: () => void;
  onCloseSetup: () => void;
  onDatabases: (view: Databases) => void;
  onInstall: (item: CatalogItem) => Promise<void>;
  onActivity: (id: string) => void;
  onCreated: (id: string) => void;
  onSelectInstance?: (id: string) => void;
  installOperation: (packageId: string) => string | undefined;
  onRefresh: () => void;
  showPostgresSetup: boolean;
  onManageComponents: (role?: string) => void;
};

export function DatabasesScreen({
  databases, packages, catalog, projects, desktop, inventoryReady, setup, onOpenSetup, onCloseSetup,
  onDatabases, onInstall, onActivity, onCreated, onSelectInstance, installOperation, onRefresh,
  showPostgresSetup, onManageComponents,
}: Props) {
  const { states, run } = useAction();
  const [expanded, setExpanded] = useState<string | null>(null);
  const [stopId, setStopId] = useState<string | null>(null);
  const [operation, setOperation] = useState<{ id: string; kind: "start" | "stop" } | null>(null);
  const [result, setResult] = useState("");
  const stopDialog = useRef<HTMLDialogElement>(null);
  const stopTrigger = useRef<HTMLButtonElement>(null);
  const instances = databases?.instances ?? [];
  const stopTarget = instances.find((instance) => instance.id === stopId);
  const stopOwners = stopTarget && databases ? instanceOwners(stopTarget, databases.bindings, projects) : [];
  const pending = states.lifecycle?.pending;
  const disabled = !desktop || !databases || pending;
  const canStopTarget = stopTarget?.state === "running" || stopTarget?.state === "orphaned";

  useEffect(() => {
    if (stopId && !stopDialog.current?.open) stopDialog.current?.showModal();
  }, [stopId]);

  function change(instance: DbInstance, kind: "start" | "stop") {
    if (disabled) return;
    const trigger = document.activeElement;
    void run("lifecycle", async () => {
      setOperation({ id: instance.id, kind });
      setResult("");
      try {
        const view = await (kind === "start" ? api.startDatabase(instance.id) : api.stopDatabase(instance.id));
        onDatabases(view);
        setResult(view.message);
        requestAnimationFrame(() => {
          if (document.activeElement === document.body || document.activeElement === trigger) {
            const detail = document.getElementById(`instance-detail-${encodeURIComponent(instance.id)}-toggle`);
            if (detail?.getClientRects().length) detail.focus();
          }
        });
      } finally {
        onRefresh();
      }
    });
  }

  return <>
    <section className="pane database-fleet" aria-labelledby="database-instances" hidden={setup}>
      <div className="project-panel-heading database-heading">
        <h2 id="database-instances" data-workspace-heading tabIndex={-1}>Managed instances</h2>
        <button id="new-database-instance" type="button" className="btn primary" disabled={!desktop || !databases}
          onClick={onOpenSetup}>New instance</button>
      </div>
      {!databases ? <p className="empty">Database instance status is unavailable.</p>
        : instances.length === 0 ? <p className="empty">No managed instances. Create one to host a project’s database.</p>
        : <div className="data-table-frame database-table-frame">
          <table className="data-table database-table" aria-labelledby="database-instances">
            <thead>
              <tr>
                <th scope="col">Server</th>
                <th scope="col">Endpoint</th>
                <th scope="col">Status</th>
                <th scope="col">Projects</th>
                <th scope="col" aria-label="Actions" />
              </tr>
            </thead>
            <tbody>
              {instances.map((instance) => {
                const name = databaseEngineName(instance.engine);
                const pkg = packages.find((item) => item.id === instance.packageId);
                const owners = instanceOwners(instance, databases.bindings, projects);
                const running = instance.state === "running";
                const orphaned = instance.state === "orphaned";
                const canStop = running || orphaned;
                const canStart = instance.state === "stopped" || instance.state === "failed";
                const missingPackage = inventoryReady && Boolean(instance.packageId) && !pkg;
                const startBlocked = canStart && missingPackage;
                const state = instance.state.charAt(0).toUpperCase() + instance.state.slice(1);
                const open = expanded === instance.id;
                const detailId = `instance-detail-${encodeURIComponent(instance.id)}`;
                const working = pending && operation?.id === instance.id;
                const error = operation?.id === instance.id ? states.lifecycle?.error : "";
                return <Fragment key={instance.id}>
                  <tr className={open ? "database-instance-expanded" : undefined}>
                    <th scope="row">{name}{pkg && <span className="mono database-version"> {pkg.version}</span>}</th>
                    <td className="mono">127.0.0.1:{instance.port}</td>
                    <td id={`${detailId}-status`}>
                      {working ? <span role="status">{operation?.kind === "start" ? "Starting…" : "Stopping…"}</span>
                        : <span className={`pill${running ? " pos" : orphaned || startBlocked ? " warn" : instance.state === "failed" ? " neg" : ""}`}>
                          {startBlocked ? "Package missing" : state}
                        </span>}
                    </td>
                    <td>{owners.length ? `${owners.length} project${owners.length === 1 ? "" : "s"}` : "—"}</td>
                    <td>
                      <div className="database-row-actions">
                        <button type="button" className="btn ghost disclosure" id={`${detailId}-toggle`}
                          aria-expanded={open} aria-controls={detailId}
                          aria-label={`Details for ${instance.id}`} onClick={() => setExpanded(open ? null : instance.id)}>Details</button>
                        {canStop && <button type="button" className="btn" aria-label={`Stop ${instance.id}`} disabled={disabled}
                          onClick={(event) => {
                            stopTrigger.current = event.currentTarget;
                            setStopId(instance.id);
                          }}>Stop</button>}
                        {canStart && <button type="button" className="btn" aria-label={`Start ${instance.id}`}
                          aria-describedby={startBlocked ? `${detailId}-status` : undefined}
                          disabled={disabled || startBlocked} onClick={() => change(instance, "start")}>
                          {instance.state === "failed" ? "Retry start" : "Start"}
                        </button>}
                      </div>
                    </td>
                  </tr>
                  {error && <tr className="database-instance-note">
                    <td colSpan={5}><p className="error" role="alert">{error}</p></td>
                  </tr>}
                  <tr id={detailId} className="database-instance-detail" hidden={!open}>
                    <td colSpan={5}>
                      <div className="database-instance-facts">
                        <dl>
                          <dt>Data directory</dt><dd className="mono">{instance.dataDir}</dd>
                          {missingPackage && <><dt>Recorded package</dt><dd>{instance.packageId} · unavailable</dd></>}
                          <dt>Connected projects</dt><dd>{owners.length ? owners.join(", ") : "None"}</dd>
                        </dl>
                      </div>
                      {running && onSelectInstance && <div className="database-instance-actions">
                        <button type="button" className="btn" onClick={() => onSelectInstance(instance.id)}>Use this instance</button>
                      </div>}
                    </td>
                  </tr>
                </Fragment>;
              })}
            </tbody>
          </table>
        </div>}
      {result && <p className="hint database-fleet-result" role="status">{result}</p>}
    </section>
    <ConfirmationDialog dialogRef={stopDialog} className="database-stop-dialog"
      title={stopTarget ? `Stop ${databaseEngineName(stopTarget.engine)} on port ${stopTarget.port}?` : "Stop database instance?"}
      description={stopTarget
        ? `Stopping this instance disconnects ${stopOwners.length ? stopOwners.join(", ") : "any active clients"} until it starts again. Its data stays on disk.`
        : "This instance is no longer available."}
      confirmLabel="Stop instance" disabled={disabled || !canStopTarget}
      onClose={() => {
        setStopId(null);
        const trigger = stopTrigger.current;
        if (trigger?.getClientRects().length && !trigger.disabled) trigger.focus();
      }}
      onConfirm={() => { if (stopTarget && canStopTarget) change(stopTarget, "stop"); }} />
    {setup && <DatabaseSetup databases={databases} packages={packages} catalog={catalog} desktop={desktop}
      inventoryReady={inventoryReady} onCloseSetup={onCloseSetup} onDatabases={onDatabases}
      onInstall={onInstall} onActivity={onActivity} onCreated={(id) => {
        setExpanded(id);
        onCreated(id);
      }} installOperation={installOperation} onRefresh={onRefresh}
      showPostgresSetup={showPostgresSetup} onManageComponents={onManageComponents} />}
  </>;
}

type SetupProps = Omit<Props, "projects" | "setup" | "onOpenSetup" | "onSelectInstance">;

function DatabaseSetup({
  databases, packages, catalog, desktop, inventoryReady, onCloseSetup, onDatabases, onInstall, onActivity,
  onCreated, installOperation, onRefresh, showPostgresSetup, onManageComponents,
}: SetupProps) {
  const { states, run } = useAction();
  const [packageId, setPackageId] = useState("");
  const [port, setPort] = useState("");
  const [plan, setPlan] = useState<DbCreatePlan | null>(null);
  const [review, setReview] = useState(false);
  const [lastReview, setLastReview] = useState("");
  const instances = databases?.instances ?? [];
  const isServer = (item: CatalogItem) => item.kind === "server" && ["mysql", "postgres"].includes(item.name);
  const installed = packages.filter(isServer);
  const downloadable = catalog.filter(isServer).filter((item) => !installed.some((pkg) => pkg.id === item.id));
  const hasPackages = installed.length + downloadable.length > 0;
  const availableSelection = installed.some((item) => item.id === packageId) || downloadable.some((item) => item.id === packageId);
  const pending = states.review?.pending || states.create?.pending;
  const disabled = !desktop || !databases || !inventoryReady || pending;
  const requestedPort = port.trim() === "" || port.trim() === "0" ? 0 : databasePort(port.trim(), 65534);
  const reviewKey = JSON.stringify([packageId, requestedPort]);
  const needsDownload = plan?.requiresDownload && !installed.some((item) => item.id === plan.packageId);
  const operationId = plan?.requiresDownload ? installOperation(plan.packageId) : undefined;
  const existingInstance = plan && instances.find((item) => item.engine === plan.engine && item.port === plan.port);

  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  useEffect(() => {
    focusHeading(review ? "database-review-heading" : "database-setup-heading");
  }, [review]);

  function reviewInstance() {
    if (disabled || !availableSelection || requestedPort === null) return;
    void run("review", async () => {
      setLastReview(reviewKey);
      setPlan(await api.planDatabase(packageId, requestedPort));
      setReview(true);
    });
  }

  function createInstance() {
    if (disabled || !plan || !availableSelection || existingInstance) return;
    void run("create", async () => {
      try {
        if (needsDownload) {
          const item = downloadable.find((entry) => entry.id === plan.packageId);
          if (!item) throw new Error("The reviewed server package is unavailable. Review the instance again.");
          await onInstall(item);
        }
        const view = await api.createDatabase(plan);
        onDatabases(view);
        const created = view.instances.find((instance) => instance.engine === plan.engine && instance.port === plan.port);
        if (!created) throw new Error("The engine did not return the new instance. Check Database instances before trying again.");
        if (mounted.current) onCreated(created.id);
      } finally {
        onRefresh();
      }
    });
  }

  function backToSetup() {
    setReview(false);
    setPlan(null);
  }

  if (review && plan) {
    return <section className="pane database-setup" aria-labelledby="database-review-heading">
      <h2 id="database-review-heading" tabIndex={-1} data-workspace-heading>Review instance</h2>
      <dl className="database-review">
        <dt>Server</dt><dd>{databaseEngineName(plan.engine)} {plan.version} · {plan.target}</dd>
        <dt>Package</dt><dd>{needsDownload ? "Download and verify from the bundled catalog" : "Use the installed package"}</dd>
        <dt>Endpoint</dt><dd className="mono">127.0.0.1:{plan.port}</dd>
        <dt>Data directory</dt><dd className="mono">{plan.dataDir}</dd>
      </dl>
      {states.create?.error && <p className="error" role="alert">{states.create.error}</p>}
      {!availableSelection && <p className="hint">The selected server package is unavailable. Go back to choose another.</p>}
      {existingInstance && <p className="hint">An instance now exists at this endpoint. Open the list to check its status.</p>}
      {pending && <p className="hint" role="status">Creating instance…</p>}
      <div className="database-setup-actions">
        <button type="button" className="btn" disabled={pending} onClick={backToSetup}>Back</button>
        {operationId && <button id="database-install-activity" type="button" className="btn ghost" onClick={() => onActivity(operationId)}>View activity</button>}
        {existingInstance ? <button type="button" className="btn primary" onClick={onCloseSetup}>View instances</button>
          : <button type="button" className="btn primary" disabled={disabled || !availableSelection} onClick={createInstance}>
            {needsDownload ? "Download and create" : "Create and start"}
          </button>}
      </div>
    </section>;
  }

  const recordServer = <button id="record-database-server" type="button" className={hasPackages ? "btn" : "btn primary"}
    disabled={!desktop || pending} onClick={() => onManageComponents("mysql")}>Record an existing server</button>;

  return <section className="pane database-setup" aria-labelledby="database-setup-heading">
    <div className="project-panel-heading database-heading">
      <h2 id="database-setup-heading" tabIndex={-1} data-workspace-heading>New instance</h2>
      {hasPackages && recordServer}
    </div>
    {!inventoryReady && desktop && <p className="hint">Server packages are unavailable while the inventory loads.</p>}
    {inventoryReady && !hasPackages && <>
      <p className="empty">Record an existing MySQL or PostgreSQL installation to create an instance.</p>
      {recordServer}
    </>}
    {showPostgresSetup && <PostgresSetup onManageComponents={() => onManageComponents("postgres")} />}
    <form className="database-setup-form" onSubmit={(event) => {
      event.preventDefault();
      reviewInstance();
    }}>
      {inventoryReady && hasPackages && <fieldset className="database-fields" disabled={disabled}>
        <div className="field">
          <label htmlFor="database-package">Server package</label>
          <select id="database-package" className="input" value={packageId} onChange={(event) => setPackageId(event.target.value)}>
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
          <input id="database-port" className="input" inputMode="numeric" value={port} placeholder="Automatic"
            aria-invalid={requestedPort === null} aria-describedby="database-port-hint" onChange={(event) => setPort(event.target.value)} />
          <p className={requestedPort === null ? "error" : "hint"} id="database-port-hint">
            {requestedPort === null ? "Enter a port from 1024 to 65534." : "Leave empty for an automatic port, or enter 1024–65534."}
          </p>
        </div>
      </fieldset>}
      {lastReview === reviewKey && states.review?.error && <p className="error" role="alert">{states.review.error}</p>}
      {states.review?.pending && <p className="hint" role="status">Reviewing instance…</p>}
      <div className="database-setup-actions">
        <button type="button" className="btn" disabled={pending} onClick={onCloseSetup}>Back to instances</button>
        {hasPackages && <button type="submit" className="btn primary"
          disabled={disabled || !availableSelection || requestedPort === null}>Review instance</button>}
      </div>
    </form>
  </section>;
}
