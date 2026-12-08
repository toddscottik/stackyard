import { useEffect, useRef, useState } from "react";
import { api, type Databases, type DbCredentials, type Project } from "../api";
import { useAction } from "../useAction";
import { databaseEngineName, databasePort } from "./Databases";
import { ServiceDatabaseMappings } from "./ServiceDatabaseMappings";

export function ProjectDatabases({ projectId, services, databases, enabled, onDatabases, onManageInstances, onRefresh,
  instanceTarget, onBackup }: {
  projectId: string;
  services: Project["services"];
  databases: Databases | null;
  enabled: boolean;
  onDatabases: (view: Databases) => void;
  onManageInstances: (setup?: boolean) => void;
  onRefresh: () => void;
  instanceTarget?: string;
  onBackup: (selection: string) => void;
}) {
  const { states, run } = useAction();
  const [instanceId, setInstanceId] = useState(instanceTarget ?? "");
  const [connectMode, setConnectMode] = useState<"managed" | "existing" | "sqlite" | "">(
    instanceTarget ? "managed" : "",
  );
  useEffect(() => {
    if (instanceTarget) { setInstanceId(instanceTarget); setConnectMode("managed"); }
  }, [instanceTarget]);
  const [name, setName] = useState("");
  const [engine, setEngine] = useState("mysql");
  const [host, setHost] = useState("127.0.0.1");
  const [port, setPort] = useState("3306");
  const [database, setDatabase] = useState("");
  const [user, setUser] = useState("");
  const [password, setPassword] = useState("");
  const [file, setFile] = useState("");
  const [confirmDetach, setConfirmDetach] = useState("");
  const [result, setResult] = useState("");
  const bindings = databases?.bindings.filter((row) => row.projectId === projectId) ?? [];
  const sqlite = databases?.sqlite.find((row) => row.projectId === projectId);
  const instances = databases?.instances ?? [];
  const running = instances.filter((instance) => instance.state === "running");
  const instance = running.find((item) => item.id === instanceId);
  const disabled = !enabled || !databases || states.change?.pending || states.browse?.pending;
  const path = file.trim();
  const remotePort = databasePort(port.trim());

  function action(operation: () => Promise<Databases>) {
    void run("change", async () => {
      setResult("");
      try {
        const view = await operation();
        onDatabases(view);
        setResult(view.message);
      } finally {
        onRefresh();
      }
    });
  }

  return <div className="project-databases project-panel-grid">
    <section className="project-panel" aria-labelledby="project-connections-heading">
    <header className="project-panel-heading">
      <h3 id="project-connections-heading">Connect a database</h3>
      <button type="button" className="btn" id="manage-instances" onClick={() => onManageInstances()}>Manage instances</button>
    </header>
    {!databases && <p className="hint">Connection details appear when database status is available.</p>}
    <div className="row" role="group" aria-label="Connection type">
      <button type="button" className="btn" aria-pressed={connectMode === "managed"} onClick={() => setConnectMode("managed")}>Use a managed instance</button>
      <button type="button" className="btn" aria-pressed={connectMode === "existing"} onClick={() => setConnectMode("existing")}>Attach an existing database</button>
      <button type="button" className="btn" aria-pressed={connectMode === "sqlite"} onClick={() => setConnectMode("sqlite")}>Use SQLite</button>
    </div>
    <ul className="slips">
      {bindings.map((row) => {
        const server = instances.find((item) => item.id === row.instanceId);
        const ready = row.external || server?.state === "running";
        return <li className="database-entry" key={row.connectionId}>
          <div className="database-entry-heading">
            <strong>{row.databaseName}</strong>
            <span className={ready && !row.external ? "pill pos" : "pill"}>{row.external ? "External" : server?.state ?? "Unavailable"}</span>
          </div>
          <p className="hint">{databaseEngineName(row.engine)} · {row.userName} · <span className="mono">{row.host}:{row.port}</span></p>
          {!ready && <p className="hint">Start the managed instance before checking this connection.</p>}
          <div className="row">
            <button type="button" className="btn" disabled={disabled || !ready} aria-label={`Check ${row.connectionId}`}
              onClick={() => action(() => api.checkDatabase(projectId, row.connectionId))}>Check connection</button>
            {!row.external && <button type="button" className="btn" disabled={disabled || !ready}
              onClick={() => onBackup(`db:${row.connectionId}`)}>Back up</button>}
            {confirmDetach === row.connectionId ? <>
              <p className="hint database-stop-impact">Detach {row.connectionId} from this project? The database and account stay in place. Service mappings that use it will need a new connection.</p>
              <button type="button" className="btn" disabled={disabled} onClick={() => action(async () => {
                const view = await api.detachDatabase(projectId, row.connectionId);
                setConfirmDetach("");
                return view;
              })}>Confirm detach</button>
              <button type="button" className="btn ghost" disabled={disabled} onClick={() => setConfirmDetach("")}>Cancel</button>
            </> : <button type="button" className="btn ghost" disabled={disabled}
              aria-label={`Detach ${row.connectionId}`} onClick={() => setConfirmDetach(row.connectionId)}>Detach</button>}
          </div>
          <Credentials projectId={projectId} connectionId={row.connectionId} databaseName={row.databaseName} enabled={!disabled} />
        </li>;
      })}
      {sqlite && <li className="database-entry">
        <div className="database-entry-heading"><strong>SQLite</strong></div>
        <p className="hint mono">{sqlite.path}</p>
        <button type="button" className="btn" disabled={disabled}
          onClick={() => action(() => api.checkDatabase(projectId, null))}>Check SQLite file</button>
        <button type="button" className="btn" disabled={disabled} onClick={() => onBackup("sqlite")}>Back up</button>
      </li>}
    </ul>
    <section hidden={connectMode !== "managed"} aria-label="Create database and user">
      <h4>Create database and user</h4>
      {running.length === 0 && <div className="row">
        <p className="hint">Start a managed MySQL or PostgreSQL instance to create a database.</p>
        <button type="button" className="btn" id="set-up-instance" onClick={() => onManageInstances(instances.length === 0)}>
          {instances.length ? "Start an instance" : "Set up an instance"}
        </button>
      </div>}
      <form onSubmit={(event) => {
        event.preventDefault();
        if (disabled || !instance) return;
        action(async () => {
          const view = await api.addDatabase(instance.id, projectId, name.trim());
          setName("");
          return view;
        });
      }}>
        <fieldset className="database-fields" disabled={disabled || running.length === 0}>
          <div className="field">
            <label htmlFor="project-database-instance">Running instance</label>
            <select id="project-database-instance" className="input" value={instance?.id ?? ""}
              onChange={(event) => setInstanceId(event.target.value)} required>
              <option value="">Choose an instance</option>
              {running.map((item) => <option key={item.id} value={item.id}>{databaseEngineName(item.engine)} · 127.0.0.1:{item.port}</option>)}
            </select>
          </div>
          <div className="field">
            <label htmlFor="project-database-name">Database and user name</label>
            <input id="project-database-name" className="input" value={name} onChange={(event) => setName(event.target.value)}
              maxLength={63} pattern="[a-z][a-z0-9_]*" required />
            <p className="hint">Use lowercase letters, digits and underscores. Begin with a letter.</p>
          </div>
          <button type="submit" className="btn primary">Create database and user</button>
        </fieldset>
      </form>
    </section>
    <section hidden={connectMode !== "existing"} aria-label="Attach an existing database">
      <form onSubmit={(event) => {
        event.preventDefault();
        if (disabled || remotePort === null) return;
        action(async () => {
          const view = await api.attachDatabase({ projectId, engine, host: host.trim(), port: remotePort,
            database: database.trim(), user: user.trim(), password });
          setPassword("");
          setDatabase("");
          return view;
        });
      }}>
        <fieldset className="database-fields" disabled={disabled}>
          <div className="field">
            <label htmlFor="attach-database-engine">Engine</label>
            <select id="attach-database-engine" className="input" value={engine} onChange={(event) => {
              setEngine(event.target.value);
              setPort(event.target.value === "mysql" ? "3306" : "5432");
            }}>
              <option value="mysql">MySQL</option>
              <option value="postgres">PostgreSQL</option>
            </select>
          </div>
          <div className="field">
            <label htmlFor="attach-database-host">Loopback host</label>
            <input id="attach-database-host" className="input" value={host} onChange={(event) => setHost(event.target.value)} required />
          </div>
          <div className="field">
            <label htmlFor="attach-database-port">Port</label>
            <input id="attach-database-port" className="input" inputMode="numeric" value={port} required
              onChange={(event) => setPort(event.target.value)} aria-invalid={remotePort === null} />
          </div>
          <div className="field">
            <label htmlFor="attach-database-name">Database</label>
            <input id="attach-database-name" className="input" value={database} onChange={(event) => setDatabase(event.target.value)}
              maxLength={63} pattern="[a-z][a-z0-9_]*" required />
          </div>
          <div className="field">
            <label htmlFor="attach-database-user">User</label>
            <input id="attach-database-user" className="input" value={user} onChange={(event) => setUser(event.target.value)}
              maxLength={63} pattern="[a-z][a-z0-9_]*" required />
          </div>
          <div className="field">
            <label htmlFor="attach-database-password">Password</label>
            <input id="attach-database-password" className="input" type="password" autoComplete="off"
              value={password} onChange={(event) => setPassword(event.target.value)} />
          </div>
          <button type="submit" className="btn primary" disabled={remotePort === null}>Attach database</button>
        </fieldset>
      </form>
    </section>
    <section hidden={connectMode !== "sqlite"} aria-label="SQLite file">
      <form onSubmit={(event) => {
        event.preventDefault();
        if (disabled || !path) return;
        action(() => api.useSqlite(projectId, path));
      }}>
        <fieldset className="database-fields" disabled={disabled}>
          <div className="field">
            <label htmlFor="project-sqlite-path">File inside this project</label>
            <input id="project-sqlite-path" className="input" value={file} placeholder="data/app.sqlite"
              onChange={(event) => setFile(event.target.value)} aria-describedby="sqlite-path-help" required />
            <p className="hint" id="sqlite-path-help">{path ? "A new path creates an empty file." : "Choose a SQLite file or enter a project-relative path."}</p>
          </div>
          <div className="row">
            <button type="button" className="btn" onClick={() => void run("browse", async () => {
              const selected = await api.pickSqliteFile();
              if (selected) setFile(selected);
            })}>Browse…</button>
            <button type="submit" className="btn primary" disabled={!path}>Use SQLite file</button>
          </div>
        </fieldset>
      </form>
    </section>
    {states.change?.pending && <p className="hint" role="status">Updating project databases…</p>}
    {result && <p className="hint" role="status">{result}</p>}
    {states.change?.error && <p className="action-error" role="alert">{states.change.error}</p>}
    {states.browse?.error && <p className="action-error" role="alert">{states.browse.error}</p>}
    </section>
    <details open={bindings.length > 0 || Boolean(sqlite) ? true : undefined}>
      <summary>Service environment</summary>
      <ServiceDatabaseMappings projectId={projectId} services={services} databases={databases} enabled={enabled} />
    </details>
  </div>;
}

function Credentials({ projectId, connectionId, databaseName, enabled }: {
  projectId: string; connectionId: string; databaseName: string; enabled: boolean;
}) {
  const { states, run } = useAction();
  const panel = useRef<HTMLDetailsElement>(null);
  const revision = useRef(0);
  const [credentials, setCredentials] = useState<DbCredentials | null>(null);
  const [copied, setCopied] = useState("");
  const pending = states.credential?.pending;
  useEffect(() => {
    if (!enabled) setCredentials(null);
    return () => { revision.current += 1; };
  }, [enabled]);

  function copy(url: boolean) {
    void run("credential", async () => {
      setCopied("");
      await api.copyDatabaseCredential(projectId, connectionId, url);
      if (panel.current?.open) setCopied(url ? "Connection URL copied." : "Password copied.");
    });
  }

  return <details className="database-credentials" ref={panel} onToggle={() => {
    if (!panel.current?.open) {
      revision.current += 1;
      setCredentials(null);
      setCopied("");
    }
  }}>
    <summary>Credentials</summary>
    <div className="row">
      {credentials && enabled ? <button type="button" className="btn" onClick={() => setCredentials(null)}>Hide credentials</button> : (
        <button type="button" className="btn" disabled={!enabled || pending} onClick={() => void run("credential", async () => {
          setCopied("");
          const request = revision.current;
          const value = await api.databaseCredentials(projectId, connectionId);
          if (request === revision.current && panel.current?.open) setCredentials(value);
        })}>Reveal credentials</button>
      )}
      <button type="button" className="btn ghost" disabled={!enabled || pending} aria-label={`Copy password for ${databaseName}`} onClick={() => copy(false)}>Copy password</button>
      <button type="button" className="btn ghost" disabled={!enabled || pending} aria-label={`Copy URL for ${databaseName}`} onClick={() => copy(true)}>Copy URL</button>
    </div>
    {credentials && enabled && <dl className="database-revealed">
      <dt>Password</dt><dd><code>{credentials.password || "(empty)"}</code></dd>
      <dt>Connection URL</dt><dd><code>{credentials.url}</code></dd>
    </dl>}
    <div className="hint" role="status">{copied}</div>
    {states.credential?.error && <p className="action-error" role="alert">{states.credential.error}</p>}
  </details>;
}
