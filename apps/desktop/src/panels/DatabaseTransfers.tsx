import { useEffect, useRef, useState } from "react";
import { api, type Databases, type DatabaseTransfer } from "../api";
import { useAction } from "../useAction";
import type { ActivityController } from "./Activity";
import { databaseEngineName } from "./Databases";

export function DatabaseTransfers({ projectId, databases, enabled, activity, onActivity, backupTarget }: {
  projectId: string;
  databases: Databases | null;
  enabled: boolean;
  activity: ActivityController;
  onActivity: (id: string) => void;
  backupTarget?: { selection: string };
}) {
  const details = useRef<HTMLDetailsElement>(null);
  const [selection, setSelection] = useState("");
  const [operation, setOperation] = useState<"backup" | "restore">("restore");
  const [source, setSource] = useState("");
  const [destination, setDestination] = useState("");
  const [newDatabase, setNewDatabase] = useState("");
  const { states, run } = useAction();
  const connections = databases?.bindings.filter((binding) => binding.projectId === projectId && !binding.external) ?? [];
  const sqlite = databases?.sqlite.find((file) => file.projectId === projectId);
  const isSqlite = selection === "sqlite";
  const connection = connections.find((binding) => selection === `db:${binding.connectionId}`);
  const instance = databases?.instances.find((item) => item.id === connection?.instanceId);
  const restore = operation === "restore";
  const ready = isSqlite ? restore || Boolean(sqlite) : Boolean(connection && instance?.state === "running");
  const extension = isSqlite ? ".sqlite" : connection?.engine === "postgres" ? ".dump" : ".sql";
  const format = isSqlite ? "SQLite (.sqlite)" : connection?.engine === "postgres" ? "PostgreSQL custom archive (.dump)" : "MySQL dump (.sql)";
  const entry = activity.databaseTransferEntry(projectId);
  const busy = activity.databaseTransferPending(projectId) || entry?.state === "running";
  const disabled = !enabled || !databases || busy || states.browse?.pending || states.submit?.pending;

  function resetPaths(next: string) {
    const database = connections.find((item) => next === `db:${item.connectionId}`);
    setSource("");
    setDestination("");
    setNewDatabase(database ? database.databaseName.slice(0, 54) + "_restored" : "");
  }

  useEffect(() => {
    if (!backupTarget || !details.current) return;
    setOperation("backup");
    setSelection(backupTarget.selection);
    resetPaths(backupTarget.selection);
    details.current.open = true;
    document.getElementById("transfer-database")?.focus();
  }, [backupTarget]);

  function chooseFile(input: boolean) {
    void run("browse", async () => {
      const name = isSqlite ? "database" : connection?.databaseName ?? "database";
      const path = input
        ? await api.pickDatabaseBackup()
        : await api.saveDatabaseFile(name + (restore ? "-restored" : "-backup") + extension);
      if (path) (input ? setSource : setDestination)(path);
    });
  }

  function submit() {
    if (disabled || !ready) return;
    const input = source.trim();
    const output = destination.trim();
    const target = newDatabase.trim();
    if ((restore && !input) || ((!restore || isSqlite) && !output)) return;

    let transfer: DatabaseTransfer;
    if (isSqlite) {
      transfer = restore
        ? { kind: "sqlite_restore", source: input, destination: output }
        : { kind: "sqlite_backup", destination: output };
    } else {
      if (!connection || (restore && (!/^[a-z][a-z0-9_]{0,62}$/.test(target) || target === connection.databaseName))) return;
      transfer = restore
        ? { kind: "restore", connectionId: connection.connectionId, source: input, newDatabase: target }
        : { kind: "backup", connectionId: connection.connectionId, destination: output };
    }
    void run("submit", () => activity.startDatabaseTransfer(projectId, transfer));
  }

  return <details ref={details} className="project-database-transfers">
    <summary>{operation === "backup" && selection ? "Back up database" : "Restore from file"}{busy ? " · In progress" : ""}</summary>
    <form onSubmit={(event) => { event.preventDefault(); submit(); }}>
      <fieldset className="database-fields" disabled={disabled}>
        <div className="transfer-fields">
          <div className="field">
            <label htmlFor="transfer-database">Database</label>
            <select id="transfer-database" className="input" value={isSqlite || connection ? selection : ""} required
              onChange={(event) => { setSelection(event.target.value); resetPaths(event.target.value); }}>
              <option value="">Choose a database</option>
              {connections.map((binding) => <option key={binding.connectionId} value={`db:${binding.connectionId}`}>
                {binding.databaseName} · {databaseEngineName(binding.engine)}
              </option>)}
              <option value="sqlite">SQLite</option>
            </select>
          </div>
          <div className="field">
            <label htmlFor="transfer-operation">Operation</label>
            <select id="transfer-operation" className="input" value={operation}
              onChange={(event) => { setOperation(event.target.value === "restore" ? "restore" : "backup"); resetPaths(selection); }}>
              <option value="backup">Create backup</option>
              <option value="restore">Restore backup</option>
            </select>
          </div>
        </div>
        {!connection && !isSqlite && <p className="hint">Choose a managed database connection or SQLite.</p>}
        {isSqlite && !restore && !sqlite && <p className="hint">Select a SQLite file for this project first.</p>}
        {connection && !ready && <p className="hint">Start the instance for {connection.databaseName} in Databases before transferring it.</p>}
        {ready && <>
          {restore ? <p className="hint">Choose a trusted {format} backup. The restore creates a separate {isSqlite ? "file" : "database"} and keeps the project’s current connection.</p>
            : <p className="hint">{isSqlite && sqlite ? <><span className="mono">{sqlite.path}</span> · </> : null}{format}. The destination must be a new file.</p>}
          <div className="transfer-files">
            {restore && <div className="field">
              <label htmlFor="transfer-source">Backup file</label>
              <div className="transfer-path">
                <input id="transfer-source" className="input" value={source} placeholder="Absolute path" onChange={(event) => setSource(event.target.value)} required />
                <button type="button" className="btn" onClick={() => chooseFile(true)}>Open backup…</button>
              </div>
            </div>}
            {restore && !isSqlite ? <div className="field">
              <label htmlFor="transfer-new-database">New database name</label>
              <input id="transfer-new-database" className="input" value={newDatabase} onChange={(event) => setNewDatabase(event.target.value)}
                required maxLength={63} pattern="[a-z][a-z0-9_]*" />
              {newDatabase && newDatabase === connection?.databaseName && <p className="hint">Use a different name from the current database.</p>}
            </div> : <div className="field">
              <label htmlFor="transfer-destination">{restore ? "Restored SQLite file" : "Save backup as"}</label>
              <div className="transfer-path">
                <input id="transfer-destination" className="input" value={destination} placeholder="Absolute path" onChange={(event) => setDestination(event.target.value)} required />
                <button type="button" className="btn" onClick={() => chooseFile(false)}>Choose destination…</button>
              </div>
            </div>}
          </div>
          <button type="submit" className="btn primary" disabled={restore && !isSqlite && newDatabase === connection?.databaseName}>
            {restore ? "Restore to new target" : "Create backup"}
          </button>
        </>}
      </fieldset>
    </form>
    {states.browse?.error && <p className="action-error" role="alert">{states.browse.error}</p>}
    {states.submit?.error && entry?.state !== "request failed" && <p className="action-error" role="alert">{states.submit.error}</p>}
    {entry && <div className="transfer-status">
      <p className={entry.state === "failed" || entry.state === "request failed" ? "action-error" : "hint"} role="status">
        {entry.cancelling ? "Cancelling…" : entry.state === "running" ? "Transfer in progress…" : entry.message || entry.state}
      </p>
      {entry.error && <p className="action-error" role="alert">{entry.error}</p>}
      {entry.state === "running" && <button type="button" className="btn" disabled={!enabled || entry.cancelling}
        onClick={() => void activity.cancel(entry.id)}>Cancel transfer</button>}
      <button type="button" className="btn ghost" onClick={() => onActivity(entry.id)}>View activity</button>
    </div>}
  </details>;
}
