import { useEffect, useRef, useState } from "react";
import { api, errorText, withNativeFocus, type ConfigDiagnostic, type ConfigDraft, type ConfigForm, type ConfigInspection, type ConfigReview, type Project } from "../api";
import { ConfirmAction } from "../ConfirmAction";

type Props = { project: Project; engineId: number | null; enabled: boolean; published: boolean; operationActive: boolean;
  onSite: () => void; onActivity: () => void;
  onProject: (project: Project) => void; onSaved?: () => void };

export function ProjectImport({ enabled, onImport }: { enabled: boolean; onImport: (project: Project) => void }) {
  const [root, setRoot] = useState("");
  const browseButton = useRef<HTMLButtonElement>(null);
  const [inspection, setInspection] = useState<ConfigInspection | null>(null);
  const [form, setForm] = useState<ConfigForm | null>(null);
  const [review, setReview] = useState<ConfigReview | null>(null);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [failed, setFailed] = useState<"inspect" | "browse" | "preview" | "save" | null>(null);
  const sequence = useRef(0);
  useEffect(() => {
    if (!inspection) return;
    const panel = document.getElementById("workspace-Configuration");
    if (panel?.dataset.focusTarget === "add-project-service" && panel.contains(document.activeElement)) {
      document.getElementById("add-project-service")?.focus();
    }
  }, [inspection]);
  function invalidate() { sequence.current++; setReview(null); setBusy(""); }
  async function inspect(path = root) {
    if (!path.trim() || !enabled) return;
    invalidate(); const current = ++sequence.current; setBusy("inspect"); setError(""); setFailed(null);
    try { const result = await api.inspectConfig(path.trim()); if (current === sequence.current) { setInspection(result); setForm(result.form); setRoot(result.root); } }
    catch (err) { if (current === sequence.current) { setFailed("inspect"); setError(errorText(err)); } }
    finally { if (current === sequence.current) setBusy(""); }
  }
  function browse() {
    return withNativeFocus(async () => {
      setBusy("browse"); setError(""); setFailed(null);
      try {
        const path = await api.pickProjectFolder();
        if (path) {
          setRoot(path); setInspection(null); setForm(null); invalidate();
          await inspect(path);
        }
      } catch (err) { setFailed("browse"); setError(errorText(err)); }
      finally { setBusy(""); }
    });
  }
  function draft(): ConfigDraft | null { return inspection ? { root: inspection.root, revision: inspection.revision, form } : null; }
  async function preview() {
    const value = draft(); if (!value || !enabled) return;
    const current = ++sequence.current; setBusy("preview"); setError(""); setFailed(null); setReview(null);
    try { const result = await api.previewConfig(value); if (current === sequence.current) setReview(result); }
    catch (err) { if (current === sequence.current) { setFailed("preview"); setError(errorText(err)); } }
    finally { if (current === sequence.current) setBusy(""); }
  }
  async function save() {
    const value = draft(); if (!value || !review || !enabled) return;
    const current = ++sequence.current; setBusy("save"); setError(""); setFailed(null);
    try {
      const result = await api.applyConfig(value, review.fingerprint);
      if (current !== sequence.current) return;
      setReview(null); setRoot(""); setInspection(null); setForm(null); onImport(result);
    }
    catch (err) { if (current === sequence.current) { setFailed("save"); setReview(null); setError(errorText(err)); } }
    finally { if (current === sequence.current) setBusy(""); }
  }
  const reviewOnly = inspection?.existing && !inspection.project_id && !inspection.form;
  return <section className="config-card" aria-label="Import project">
    <p className="hint">Choose a folder. Stackyard inspects its files and shows the evidence behind each suggestion.</p>
    <div className="config-path"><label className="sr-only" htmlFor="import-root">Project folder</label>
      <input id="import-root" className="input" value={root} disabled={busy !== ""} onChange={e => {
        setRoot(e.target.value); setInspection(null); setForm(null); setFailed(null); setError(""); invalidate();
      }} placeholder="Path to project folder" />
      <button className="btn" type="button" ref={browseButton} aria-label="Browse for project folder" disabled={!enabled || busy !== ""} onClick={() => void browse()}>Browse…</button>
      <button className="btn" type="button" disabled={!enabled || !root.trim() || busy !== ""} onClick={() => void inspect()}>Inspect folder</button>
    </div>
    {inspection && <>
      <p className="path mono">{inspection.root}</p>
      <Evidence items={inspection.evidence} />
      <Diagnostics items={inspection.diagnostics} />
      {reviewOnly ? <p className="hint">This folder has a legacy manifest. Review and import it without editing advanced manifest fields here.</p> :
        form ? <fieldset disabled={busy !== ""} className="config-controls"><ConfigEditor form={form} registered={Boolean(inspection.project_id)} original={inspection.form} onChange={next => { setForm(next); invalidate(); }} /></fieldset> :
          <p className="hint">No safe service suggestion is available. Open this folder in an editor to configure it manually.</p>}
      {form || reviewOnly ? <>
        <div className="row"><button className="btn primary" type="button" disabled={!enabled || busy !== ""} onClick={() => void preview()}>{busy === "preview" ? "Preparing…" : "Preview changes"}</button></div>
        {review && <Review review={review} onSave={save} saving={busy === "save"} enabled={enabled} label="Save and import" />}
      </> : null}
    </>}
    {busy === "inspect" || busy === "browse" ? <p role="status" className="hint">{busy === "inspect" ? "Inspecting folder…" : "Opening folder picker…"}</p> : null}
    {error && <div role="alert" className="notice">
      <span>{failed === "inspect" ? "Could not inspect the project folder." : failed === "browse" ? "Could not open the folder picker."
        : failed === "preview" ? "Could not preview the import." : "Could not save the import. Preview the changes again."} {error}</span>
      {failed === "browse" && <button className="btn" type="button" disabled={!enabled || busy !== ""} onClick={() => { browseButton.current?.focus(); void browse(); }}>Retry folder picker</button>}
    </div>}
  </section>;
}

export function ProjectConfiguration({ project, engineId, enabled, published, operationActive, onSite, onActivity, onProject, onSaved }: Props) {
  const [inspection, setInspection] = useState<ConfigInspection | null>(null);
  const [form, setForm] = useState<ConfigForm | null>(null);
  const [review, setReview] = useState<ConfigReview | null>(null);
  const [busy, setBusy] = useState(""); const [error, setError] = useState("");
  const [mustReload, setMustReload] = useState(false);
  const [saveUnconfirmed, setSaveUnconfirmed] = useState(false);
  const submitted = useRef<{ revision: string; form: ConfigForm } | null>(null);
  const saving = useRef(false);
  const sequence = useRef(0);
  const active = project.services.some(s => ["starting", "stopping", "running", "orphaned"].includes(s.state) || s.pid !== null);
  const canChange = !active && !published && !operationActive;
  const dirty = Boolean(form && inspection?.form && JSON.stringify(form) !== JSON.stringify(inspection.form));
  function invalidate() { sequence.current++; setReview(null); setBusy(""); }
  async function reload() {
    if (!enabled || !canChange) return;
    const current = ++sequence.current; setBusy("reload"); setError(""); setReview(null);
    try {
      const fresh = await api.reloadProject(project.id);
      if (current !== sequence.current) return;
      onProject(fresh);
      const inspected = await api.inspectConfig(project.root);
      if (current === sequence.current) {
        setInspection(inspected); setForm(inspected.form); setMustReload(false);
        submitted.current = null; setSaveUnconfirmed(false);
      }
    }
    catch (err) { if (current === sequence.current) setError("Could not reload " + project.name + ". " + errorText(err)); }
    finally { if (current === sequence.current) setBusy(""); }
  }
  function reconcile(inspected: ConfigInspection) {
    const attempt = submitted.current;
    if (attempt) {
      submitted.current = null;
      setSaveUnconfirmed(false);
      if (inspected.revision === attempt.revision) {
        setError("The manifest is unchanged. Review the edits again before saving.");
      } else if (JSON.stringify(inspected.form) === JSON.stringify(attempt.form)) {
        setInspection(inspected); setForm(inspected.form); setMustReload(true);
        setError("The reviewed changes are on disk. Reload configuration to sync the project registration.");
        return;
      }
    }
    if (inspection && inspected.revision !== inspection.revision && dirty) {
      setMustReload(true);
      setError("The manifest changed on disk. Reload configuration before applying edits.");
      return;
    }
    setInspection(inspected);
    if (!dirty) setForm(inspected.form);
    if (inspected.form && inspected.form.name !== project.name) {
      setMustReload(true);
      setError("The project name on disk differs from its registration. Reload configuration to sync them.");
    }
  }
  async function inspectOnly() {
    if (!enabled || saving.current) return;
    const current = ++sequence.current; setBusy("inspect"); setError(""); setReview(null);
    try {
      const inspected = await api.inspectConfig(project.root);
      if (current === sequence.current) reconcile(inspected);
    }
    catch (err) { if (current === sequence.current) setError("Could not read the project manifest. " + errorText(err)); }
    finally { if (current === sequence.current) setBusy(""); }
  }
  useEffect(() => () => { sequence.current++; }, []);
  useEffect(() => { void inspectOnly(); }, [project.id, engineId, enabled]);
  async function preview() {
    if (!inspection || !form || !enabled || mustReload || saveUnconfirmed) return;
    const current = ++sequence.current; setBusy("preview"); setReview(null); setError("");
    try { const result = await api.previewConfig({ root: inspection.root, revision: inspection.revision, form }); if (current === sequence.current) setReview(result); }
    catch (err) { if (current === sequence.current) setError("Could not preview configuration changes. " + errorText(err)); }
    finally { if (current === sequence.current) setBusy(""); }
  }
  async function save() {
    if (!inspection || !form || !review || !enabled || !canChange || mustReload || saveUnconfirmed || saving.current) return;
    const current = ++sequence.current;
    setBusy("save"); setError("");
    saving.current = true;
    submitted.current = { revision: inspection.revision, form };
    setSaveUnconfirmed(true);
    let applied = false;
    try {
      const result = await api.applyConfig({ root: inspection.root, revision: inspection.revision, form }, review.fingerprint);
      if (current !== sequence.current) return;
      applied = true;
      submitted.current = null;
      setSaveUnconfirmed(false);
      onProject(result); setReview(null);
      onSaved?.();
      const refreshed = await api.inspectConfig(project.root);
      if (current === sequence.current) { setInspection(refreshed); setForm(refreshed.form); }
    }
    catch (err) {
      if (current !== sequence.current) return;
      setReview(null);
      if (applied) {
        setMustReload(true);
        setError("Configuration saved. Reload to read the new manifest. " + errorText(err));
      } else {
        setError("Could not confirm the save. Check the manifest before trying again. " + errorText(err));
      }
    } finally {
      saving.current = false;
      if (current === sequence.current) setBusy("");
    }
  }
  async function openEditor() {
    setBusy("editor"); setError("");
    try { await api.openProject(project.id, "editor", ""); }
    catch (err) { setError("Could not open the project editor. " + errorText(err)); }
    finally { setBusy(""); }
  }
  return <section className="config-card" aria-label="Project configuration">
    <h3>Configuration</h3>
    <div className="row"><button type="button" className="btn" disabled={!enabled || busy !== ""} onClick={() => void openEditor()}>Open manifest folder in editor</button>
      {dirty ? <ConfirmAction label="Reload configuration" confirmLabel="Discard edits and reload"
        consequence={`Reloading will discard unsaved configuration edits for ${project.name}.`} disabled={!enabled || busy !== "" || !canChange}
        onConfirm={() => void reload()} /> :
        <button type="button" className="btn" disabled={!enabled || busy !== "" || !canChange} onClick={() => void reload()}>Reload configuration</button>}
    </div>
    {active && <p className="hint">Stop all services for {project.name} before saving or reloading its configuration.</p>}
    {published && <p className="hint">Unpublish this project’s route in <button type="button" className="btn ghost" onClick={onSite}>Site</button> before changing its registration.</p>}
    {operationActive && <p className="hint">Wait for this project’s tasks to finish in <button type="button" className="btn ghost" onClick={onActivity}>Activity</button>.</p>}
    {(mustReload || saveUnconfirmed) && error && <div className="notice" role="alert">
      <span>{error}</span>
      {saveUnconfirmed && <button type="button" className="btn" disabled={!enabled || busy !== ""} onClick={() => void inspectOnly()}>Check saved manifest</button>}
    </div>}
    {inspection && <Diagnostics items={inspection.diagnostics} />}
    {inspection?.form && form ? <><Evidence items={inspection.evidence} />
      <fieldset disabled={busy !== "" || mustReload || saveUnconfirmed} className="config-controls"><ConfigEditor form={form} registered onSite={onSite} original={inspection.form} onChange={next => { setForm(next); invalidate(); }} /></fieldset>
      <button type="button" className="btn primary" disabled={!enabled || busy !== "" || mustReload || saveUnconfirmed} onClick={() => void preview()}>Preview changes</button>
      {review && <Review review={review} enabled={enabled && canChange} saving={busy === "save"} onSave={save} label="Save configuration" />}
    </> : inspection && <p className="hint">Open the manifest folder in your editor to repair or change this configuration, then reload it.</p>}
    {busy && <p role="status" className="hint">{{
      inspect: "Reading the project manifest…", reload: "Reloading configuration…", preview: "Preparing a preview…",
      save: "Saving configuration…", editor: "Opening the project editor…",
    }[busy]}</p>}
    {error && !mustReload && !saveUnconfirmed && <p role="alert" className="action-error">{error}</p>}
  </section>;
}

function nextId(prefix: string, rows: { id: string }[]) {
  let index = 1;
  while (rows.some((row) => row.id === `${prefix}-${index}`)) index++;
  return `${prefix}-${index}`;
}

function ConfigEditor({ form, registered, original, onChange, onSite }: { onSite?: () => void; form: ConfigForm; registered: boolean; original: ConfigForm | null; onChange: (form: ConfigForm) => void }) {
  const patch = (key: keyof ConfigForm, value: unknown) => onChange({ ...form, [key]: value } as ConfigForm);
  return <div className="config-form">
    <label className="field">Project name<input className="input" value={form.name} onChange={e => patch("name", e.target.value)} /></label>
    <h4>Scopes</h4>{form.scopes.map((scope, i) => <fieldset className="config-item" key={scope.id}><legend>{scope.id}{registered ? " · existing ID" : ""}</legend>
      <div className="config-grid"><Field label="Directory" value={scope.directory} onChange={v => patch("scopes", form.scopes.map((x, n) => n === i ? { ...x, directory: v } : x))} />
        <Field label="Runtime" value={scope.runtime} disabled={Boolean(original?.scopes.some(x => x.id === scope.id))} onChange={v => patch("scopes", form.scopes.map((x, n) => n === i ? { ...x, runtime: v } : x))} />
        <Field label="Manager" value={scope.manager} onChange={v => patch("scopes", form.scopes.map((x, n) => n === i ? { ...x, manager: v } : x))} />
        <Field label="Environment" value={scope.environment} onChange={v => patch("scopes", form.scopes.map((x, n) => n === i ? { ...x, environment: v } : x))} />
        <Field label="Lockfile root" value={scope.lockfile_root} onChange={v => patch("scopes", form.scopes.map((x, n) => n === i ? { ...x, lockfile_root: v } : x))} />
      </div>{!registered || !original?.scopes.some(x => x.id === scope.id) ? <button type="button" className="btn danger" onClick={() => patch("scopes", form.scopes.filter((_, n) => n !== i))}>Remove scope</button> : null}</fieldset>)}
    <button type="button" className="btn" onClick={() => patch("scopes", [...form.scopes, { id: nextId("scope", form.scopes), directory: ".", runtime: "", manager: "", lockfile_root: "", environment: "" }])}>Add scope</button>
    <h4>Services</h4>{form.services.map((service, i) => <fieldset className="config-item" key={service.id}><legend>{service.id}{registered ? " · existing ID" : ""}</legend>
      <div className="config-grid"><Choice id={`service-${service.id}-scope`} label="Scope" choices={form.scopes.map(({ id }) => [id, id])} value={service.scope} onChange={v => patch("services", form.services.map((x, n) => n === i ? { ...x, scope: v } : x))} />
        <Field label="Working directory" value={service.working_directory} onChange={v => patch("services", form.services.map((x, n) => n === i ? { ...x, working_directory: v } : x))} />
        <Choice id={`service-${service.id}-protocol`} label="Protocol" choices={[["", "Process only"], ["http", "HTTP"], ["tcp", "TCP"], ["fastcgi", "FastCGI"]]} value={service.protocol} onChange={v => patch("services", form.services.map((x, n) => n === i ? { ...x, protocol: v } : x))} />
        <Field label="Port (auto or number)" value={service.port} onChange={v => patch("services", form.services.map((x, n) => n === i ? { ...x, port: v } : x))} />
      </div><label className="field">Command arguments (one argument per line)<textarea className="input" rows={4} value={service.command.join("\n")} onChange={e => patch("services", form.services.map((x, n) => n === i ? { ...x, command: e.target.value.split("\n") } : x))} /></label>
      {registered && <p className="hint">Existing service identifiers are retained.</p>}
      {!registered || !original?.services.some(x => x.id === service.id) ? <button type="button" className="btn danger" onClick={() => patch("services", form.services.filter((_, n) => n !== i))}>Remove service</button> : null}</fieldset>)}
    <button id={registered ? "add-project-service" : undefined} type="button" className="btn" onClick={() => patch("services", [...form.services, { id: nextId("service", form.services), scope: form.scopes[0]?.id ?? "", command: [], working_directory: ".", protocol: "", port: "auto" }])}>Add service</button>
    <h4>Site</h4>{registered ? <button type="button" className="btn" onClick={onSite}>Edit site route</button> : form.site ? <div className="config-grid"><Field label="Host" value={form.site.host} onChange={v => patch("site", { ...form.site!, host: v })} />
      <Choice label="Route" choices={[["proxy", "HTTP service"], ["static", "Static directory"], ["php", "PHP FastCGI"]]} value={form.site.handler} onChange={v => patch("site", { ...form.site!, handler: v })} />
      <Field label="Service" value={form.site.service} onChange={v => patch("site", { ...form.site!, service: v })} />
      <Field label="Document root" value={form.site.root} onChange={v => patch("site", { ...form.site!, root: v })} />
      <button type="button" className="btn danger" onClick={() => patch("site", null)}>Remove site</button></div> : <button type="button" className="btn" onClick={() => patch("site", { host: "", handler: "proxy", service: form.services[0]?.id ?? "", root: "" })}>Add site</button>}
    <p className="hint">Advanced manifest fields are available in the editor. Commands stay as argument arrays; no shell splitting is used.</p>
  </div>;
}
function Choice({ id, label, value, choices, onChange }: {
  id?: string; label: string; value: string; choices: [string, string][]; onChange: (value: string) => void;
}) {
  return <label className="field">{label}
    <select id={id} className="input" value={value} onChange={(event) => onChange(event.target.value)}>
      {!choices.some(([key]) => key === value) && <option value={value}>{value || "Choose…"}</option>}
      {choices.map(([key, title]) => <option key={key} value={key}>{title}</option>)}
    </select>
  </label>;
}
function Field({ label, value, disabled, onChange }: { label: string; value: string; disabled?: boolean; onChange: (value: string) => void }) {
  return <label className="field">{label}<input className="input" value={value} disabled={disabled} onChange={e => onChange(e.target.value)} /></label>;
}
function Evidence({ items }: { items: ConfigInspection["evidence"] }) {
  return <section className="config-evidence" aria-label="Detection evidence"><h4>Detection evidence</h4>{items.length ? <ul>{items.map((item, i) => <li key={`${item.path}-${i}`}><span className="mono">{item.path}</span> · {item.detail} <span className="meta">({item.confidence} confidence)</span></li>)}</ul> : <p className="hint">No detection evidence was found.</p>}</section>;
}
function Diagnostics({ items, linkFields }: { items: ConfigDiagnostic[]; linkFields?: boolean }) {
  return items.length ? <ul className="config-diagnostics">{items.map((item, i) => (
    <li key={`${item.code}-${i}`} className={item.severity === "error" ? "negative" : undefined}>
      {item.severity === "error" ? <strong>Error. </strong> : null}{item.message}
      {linkFields && item.service_id && (item.field.endsWith("scope") || item.field.endsWith("protocol")) && <>
        {" "}<a href={`#service-${item.service_id}-${item.field.endsWith("scope") ? "scope" : "protocol"}`}>Go to field</a>
      </>}
    </li>
  ))}</ul> : null;
}
function Review({ review, enabled, saving, onSave, label }: { review: ConfigReview; enabled: boolean; saving: boolean; onSave: () => void; label: string }) {
  return <section className="config-review"><h4>Preview</h4><Diagnostics items={review.preview.diagnostics} linkFields />
    <pre className="output">{review.manifest_text}</pre>
    <button type="button" className="btn primary" disabled={!enabled || saving || !review.preview.can_apply} onClick={onSave}>{saving ? "Saving…" : label}</button>
  </section>;
}
