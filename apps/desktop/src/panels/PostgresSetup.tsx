import { api } from "../api";
import { useAction } from "../useAction";

export function PostgresSetup({ onManageComponents, open }: { onManageComponents: () => void; open?: boolean }) {
  const { states, run } = useAction();
  const download = states.download;

  return <details className="postgres-setup" open={open}>
    <summary>Set up PostgreSQL on macOS</summary>
    <ol>
      <li>Download the Universal build of Postgres.app for PostgreSQL 16 and move it to Applications.</li>
      <li>In <strong>Components → Use an existing component</strong>, choose <strong>PostgreSQL</strong> and enter this file path.
        <code>/Applications/Postgres.app/Contents/Versions/16/bin/postgres</code>
        Use the corresponding version directory if you installed a different major version. Click <strong>Validate</strong>, then <strong>Record existing</strong>.</li>
      <li>In <strong>Databases → Create instance</strong>, select the recorded package and choose <strong>Review instance</strong>, then <strong>Create and start</strong>.</li>
      <li>In your project’s <strong>Databases</strong> tab, choose <strong>Create database and user</strong> and select the running instance.</li>
    </ol>
    <div className="row">
      <button type="button" className="btn" disabled={download?.pending}
        onClick={() => void run("download", api.openPostgresDownloads)}>Open Postgres.app downloads</button>
      <button type="button" className="btn" onClick={onManageComponents}>Open Components</button>
    </div>
    {download?.error && <p className="error" role="alert">{download.error} Open <code>https://postgresapp.com/downloads.html</code> in your browser.</p>}
  </details>;
}
