import { useCallback, useState } from "react";
import { api, type Databases, type DbDotenvPreview, type DbMapping, type DbValue, type Project } from "../api";
import { useAction } from "../useAction";
import { ConfirmAction } from "../ConfirmAction";
import { useResource } from "../useResource";

const networkValues = [
  ["url", "Connection URL"], ["host", "Host"], ["port", "Port"], ["database", "Database"],
  ["user", "User"], ["password", "Password"],
] as const;
const labels = new Map<DbValue, string>([...networkValues, ["sqlite_path", "SQLite file path"]]);

export function ServiceDatabaseMappings({ projectId, services, databases, enabled }: {
  projectId: string;
  services: Project["services"];
  databases: Databases | null;
  enabled: boolean;
}) {
  const load = useCallback(() => api.databaseMappings(projectId), [projectId]);
  const resource = useResource(load, { enabled });
  const { states, run } = useAction();
  const [serviceId, setServiceId] = useState("");
  const [source, setSource] = useState("");
  const [value, setValue] = useState<DbValue>("url");
  const [variable, setVariable] = useState("");
  const [message, setMessage] = useState("");
  const rows = resource.value ?? [];
  const instanceById = new Map(databases?.instances.map((item) => [item.id, item]));
  const connections = databases?.bindings.filter((row) => row.projectId === projectId) ?? [];
  const connectionById = new Map(connections.map((row) => [row.connectionId, row]));
  const sqlite = databases?.sqlite.some((row) => row.projectId === projectId);
  const service = services.find((item) => item.id === serviceId);
  const chosenConnection = source.startsWith("db:") ? connectionById.get(source.slice(3)) : undefined;
  const usingSqlite = source === "sqlite" && sqlite;
  const selectedSource = usingSqlite || chosenConnection ? source : "";
  const disabled = !enabled || resource.value === undefined || !!resource.error || !!states.change?.pending;

  function change(operation: () => Promise<DbMapping[]>, done: string) {
    void run("change", async () => {
      setMessage("");
      const next = await operation();
      resource.update(() => next);
      setMessage(done);
    });
  }

  return <section className="project-panel database-mappings" aria-label="Service environment">
    <h3>Service environment</h3>
    <p className="hint">Mappings apply the next time the selected service starts. Stackyard rejects variables already set by the manifest.</p>
    {resource.error && <p className="action-error" role="alert">Could not load service mappings. {resource.error}{" "}
      <button type="button" className="btn" onClick={resource.refresh} disabled={!enabled || resource.loading}>Retry mappings</button>
    </p>}
    {resource.loading && !resource.value && <p className="hint" role="status">Loading service mappings…</p>}
    {resource.value && !resource.error && rows.length === 0 && <p className="empty">Add a mapping to pass database settings to a service.</p>}
    <ul className="slips">
      {rows.map((row) => {
        const rowService = services.find((item) => item.id === row.serviceId);
        const connection = row.connectionId ? connectionById.get(row.connectionId) : undefined;
        const server = connection ? instanceById.get(connection.instanceId) : undefined;
        const missing = databases && (row.connectionId ? !connection : !sqlite);
        const status = !rowService ? "Service removed" : missing ? "Connection missing"
          : connection && !connection.external && server?.state !== "running" ? "Instance stopped or unavailable" : "";
        return <li className="database-entry database-mapping-entry" key={JSON.stringify([row.serviceId, row.variable])}>
          <div>
            <div className="database-entry-heading">
              <strong className="mono">{row.variable}</strong>
              {status && <span className="pill warn">{status}</span>}
            </div>
            <p className="hint">{row.serviceId} · {labels.get(row.value)} · {connection ? connection.databaseName : row.connectionId ?? "SQLite"}</p>
          </div>
          <ConfirmAction label="Remove mapping" confirmLabel={`Remove ${row.variable}`} className="btn ghost" disabled={disabled}
            consequence={`${row.serviceId} will no longer receive ${row.variable} from this mapping the next time it starts.`}
            onConfirm={() => change(() => api.removeDatabaseMapping(projectId, row.serviceId, row.variable), "Mapping removed.")} />
        </li>;
      })}
    </ul>
    <details>
      <summary>Add an environment mapping</summary>
      {!services.length && <p className="hint">Add a service to the project before mapping an environment variable.</p>}
      {databases && !connections.length && !sqlite && <p className="hint">Add a database connection or select a SQLite file first.</p>}
      <form onSubmit={(event) => {
        event.preventDefault();
        if (disabled || !service || !selectedSource || !variable.trim()) return;
        const mapping: DbMapping = { serviceId: service.id, variable: variable.trim(),
          value: usingSqlite ? "sqlite_path" : value, connectionId: chosenConnection?.connectionId ?? null };
        change(async () => {
          const next = await api.addDatabaseMapping(projectId, mapping);
          setVariable("");
          return next;
        }, "Mapping saved.");
      }}>
        <fieldset className="database-fields" disabled={disabled || !databases || !services.length || (!connections.length && !sqlite)}>
          <div className="field">
            <label htmlFor="db-mapping-service">Service</label>
            <select id="db-mapping-service" className="input" value={service?.id ?? ""} onChange={(event) => setServiceId(event.target.value)} required>
              <option value="">Choose a service</option>
              {services.map((item) => <option key={item.id} value={item.id}>{item.id}</option>)}
            </select>
          </div>
          <div className="field">
            <label htmlFor="db-mapping-connection">Connection</label>
            <select id="db-mapping-connection" className="input" value={selectedSource} onChange={(event) => setSource(event.target.value)} required>
              <option value="">Choose a connection</option>
              {connections.map((row) => <option key={row.connectionId} value={`db:${row.connectionId}`}>{row.databaseName}{row.external ? " (external)" : ""}</option>)}
              {sqlite && <option value="sqlite">SQLite file</option>}
            </select>
          </div>
          {!usingSqlite && <div className="field">
            <label htmlFor="db-mapping-value">Value</label>
            <select id="db-mapping-value" className="input" value={value} onChange={(event) => setValue(event.target.value as DbValue)}>
              {networkValues.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
            </select>
          </div>}
          <div className="field">
            <label htmlFor="db-mapping-variable">Variable name</label>
            <input id="db-mapping-variable" className="input mono" value={variable} required maxLength={64}
              placeholder={usingSqlite ? "SQLITE_PATH" : "DATABASE_URL"} pattern="[A-Z_][A-Z0-9_]*"
              onChange={(event) => setVariable(event.target.value)} />
            <p className="hint">Use uppercase letters, digits and underscores. Begin with a letter or underscore.</p>
          </div>
          <button type="submit" className="btn primary">Add mapping</button>
        </fieldset>
      </form>
    </details>
    {!disabled && rows.some((row) => services.some((item) => item.id === row.serviceId)) &&
      <DotenvExport key={projectId} projectId={projectId} serviceIds={services.filter((item) =>
        rows.some((row) => row.serviceId === item.id)).map((item) => item.id)} />}
    {message && <p className="hint" role="status">{message}</p>}
    {states.change?.error && <p className="action-error" role="alert">{states.change.error}</p>}
  </section>;
}

function DotenvExport({ projectId, serviceIds }: { projectId: string; serviceIds: string[] }) {
  const [selection, setSelection] = useState("");
  const [preview, setPreview] = useState<DbDotenvPreview>();
  const [added, setAdded] = useState<number>();
  const { states, run } = useAction();
  const serviceId = serviceIds.includes(selection) ? selection : "";
  const exportState = states[serviceId];

  return <details className="database-dotenv">
    <summary>Export to .env</summary>
    <fieldset className="database-fields" disabled={exportState?.pending}>
      <div className="field">
        <label htmlFor="db-dotenv-service">Service to export</label>
        <select id="db-dotenv-service" className="input" value={serviceId} onChange={(event) => {
          setSelection(event.target.value);
          setPreview(undefined);
          setAdded(undefined);
        }}>
          <option value="">Choose a service</option>
          {serviceIds.map((id) => <option key={id} value={id}>{id}</option>)}
        </select>
      </div>
      <button type="button" className="btn" disabled={!serviceId} onClick={() => void run(serviceId, async () => {
        setPreview(undefined);
        setAdded(undefined);
        setPreview(await api.previewDatabaseDotenv(projectId, serviceId));
      })}>Preview .env</button>
      {preview && serviceId && <div className="database-entry" aria-label="Dotenv review" role="group">
        <p className="mono database-dotenv-path">{preview.path}</p>
        {preview.additions.length > 0 && <div>
          <strong>Add variables</strong>
          <ul className="database-dotenv-names">{preview.additions.map((name) => <li key={name} className="mono">{name}</li>)}</ul>
        </div>}
        {preview.kept.length > 0 && <div>
          <strong>Keep existing values</strong>
          <ul className="database-dotenv-names">{preview.kept.map((name) => <li key={name} className="mono">{name}</li>)}</ul>
        </div>}
        {preview.containsCredentials && <p className="hint">This writes credentials in plaintext. Keep the file out of version control.</p>}
        {preview.additions.length === 0 ? <p className="hint">No variables to add.</p> :
          <button type="button" className="btn primary" onClick={() => void run(serviceId, async () => {
            setPreview(undefined);
            setAdded(await api.applyDatabaseDotenv(projectId, serviceId, preview.reviewId));
          })}>Write .env</button>}
      </div>}
      {exportState?.pending && <p className="hint" role="status">Working with .env…</p>}
      {exportState?.error && <p className="action-error" role="alert">{exportState.error}</p>}
      {added !== undefined && <p className="hint" role="status">Added {added} {added === 1 ? "variable" : "variables"} to .env.</p>}
    </fieldset>
  </details>;
}
