import { useCallback, useState } from "react";
import { api, type ConfigSite, type Front, type FrontSite, type Service } from "../api";
import { useAction } from "../useAction";
import { useResource } from "../useResource";
import { ConfirmAction } from "../ConfirmAction";
import "./project-site.css";

const handlers = new Map([
  ["proxy", "HTTP service"],
  ["static", "Static directory"],
  ["php", "PHP FastCGI"],
]);

function sameRoute(saved: ConfigSite | null, published: FrontSite | undefined, port: number | undefined) {
  return Boolean(saved && published && saved.host === published.host && saved.handler === published.mode &&
    saved.service === published.serviceId && saved.root === published.documentRoot &&
    (published.declaredPort == null || published.declaredPort === port));
}

type SiteDraft = { value: ConfigSite | null; baseline: ConfigSite | null; revision: string };
export type SiteDrafts = Map<string, SiteDraft>;

function sameConfig(a: ConfigSite | null, b: ConfigSite | null) {
  return a?.host === b?.host && a?.handler === b?.handler && a?.service === b?.service && a?.root === b?.root;
}

export function ProjectSite({ projectId, services, front, frontError, refreshFront, enabled, onFront, onWebSettings, drafts, onAddService }: {
  projectId: string;
  services: Service[];
  front: Front | null;
  enabled: boolean;
  frontError: string;
  refreshFront: () => void;
  onFront: (front: Front) => void;
  onWebSettings: (focus: string) => void;
  onAddService: () => void;
  drafts: SiteDrafts;
}) {
  const load = useCallback(() => api.inspectProjectSite(projectId), [projectId]);
  const config = useResource(load, { enabled });
  const { states, run } = useAction();
  const [, renderDraft] = useState(0);
  const draft = drafts.get(projectId);
  function putDraft(next?: SiteDraft) {
    if (next) drafts.set(projectId, next);
    else drafts.delete(projectId);
    renderDraft((value) => value + 1);
  }
  const [message, setMessage] = useState("");
  const saved = config.value?.site ?? null;
  const editing = draft ? draft.value : saved;
  const conflict = Boolean(draft && config.value && draft.revision !== config.value.revision && !sameConfig(draft.baseline, saved));
  const published = front?.sites.find((site) => site.projectId === projectId);
  const savedPort = config.value?.services.find((service) => service.id === saved?.service)?.port;
  const matchesPublished = sameRoute(saved, published, savedPort);
  const publishNeeded = Boolean(saved && (!matchesPublished || published?.routeChanged || front?.state !== "running"));
  const targets = config.value?.services.filter((service) => service.handler === editing?.handler) ?? [];
  const selectedTarget = targets.find((service) => service.id === editing?.service);
  const targetRunning = services.some((service) => service.id === selectedTarget?.id && service.state === "running");
  const changed = !sameConfig(editing, saved);
  const busy = Boolean(states.save?.pending || states.front?.pending);
  const editable = enabled && !busy && Boolean(config.value) && !config.error;
  const frontReady = enabled && !busy && Boolean(front);

  function change(next: ConfigSite | null) {
    setMessage("");
    if (!config.value) return;
    if (sameConfig(next, saved)) putDraft();
    else putDraft({ value: next, baseline: draft ? draft.baseline : saved, revision: draft?.revision ?? config.value.revision });
  }

  function selectHandler(handler: string) {
    if (!handler) {
      change(null);
      return;
    }
    const service = config.value?.services.find((target) => target.handler === handler);
    change({
      host: editing?.host ?? "",
      handler,
      service: editing?.handler === handler ? editing.service : service?.id ?? "",
      root: handler === "proxy" ? "" : editing?.root || "public",
    });
  }

  function save() {
    if (!editable || !changed || conflict || !config.value) return;
    const revision = config.value.revision;
    const site = editing ? { ...editing, host: editing.host.trim(), root: editing.root.trim() } : null;
    void run("save", async () => {
      const updated = await api.saveProjectSite(projectId, revision, site);
      config.update(() => updated);
      putDraft();
      setMessage("Site configuration saved.");
    });
  }

  function refreshConfig() {
    putDraft();
    setMessage("");
    config.refresh();
  }

  function frontAction(action: () => Promise<Front>, success: string) {
    setMessage("");
    void run("front", async () => {
      onFront(await action());
      setMessage(success);
    });
  }

  function publish() {
    if (!config.value || changed || conflict || config.loading) return;
    const revision = config.value.revision;
    frontAction(() => api.publishReviewedSite(projectId, revision), "Site published.");
  }

  return (
    <div className="project-site">
      <div className="project-panel-grid">
        <section className="project-panel" aria-labelledby="site-config-heading">
          <div className="project-panel-heading">
            <h3 id="site-config-heading">Site configuration</h3>
            {draft ? <ConfirmAction label="Reload saved configuration" confirmLabel="Discard changes and reload"
              consequence="Reloading will discard the unsaved edits in this Site tab."
              disabled={!enabled || busy || config.loading} onConfirm={refreshConfig} /> :
            <button className="btn ghost" type="button" disabled={!enabled || busy || config.loading}
              onClick={refreshConfig}>Reload saved configuration</button>
            }
          </div>
          {conflict && <div className="notice" role="alert">
            <span>The saved route changed while you were editing. Review your draft against the latest route.</span>
            <p className="hint">Saved route {saved ? [saved.host, saved.handler, saved.service, saved.root].filter(Boolean).join(" · ") : "None"}</p>
            <button type="button" className="btn" disabled={!editable} onClick={() => {
              if (draft && config.value) putDraft({ ...draft, baseline: saved, revision: config.value.revision });
            }}>Keep editing my draft</button>
          </div>}
          {!enabled && <p className="hint">Connect to the engine to edit this site.</p>}
          {config.loading && !config.value && <p className="hint" role="status">Reading site configuration…</p>}
          {config.error && <p className="action-error" role="alert">{config.error}</p>}
          {config.value && <form className="site-form" onSubmit={(event) => { event.preventDefault(); save(); }}>
            <fieldset className="site-fields" disabled={!editable}>
              <div className="field">
                <label htmlFor="site-handler">Route</label>
                <select id="site-handler" className="input" value={editing?.handler ?? ""} onChange={(event) => selectHandler(event.target.value)}>
                  <option value="">No site configured</option>
                  {[...handlers].map(([handler, label]) => <option key={handler} value={handler}>{label}</option>)}
                </select>
              </div>
              {editing && <>
                <div className="field">
                  <label htmlFor="site-host">Local hostname</label>
                  <input id="site-host" className="input mono" value={editing.host} onChange={(event) => change({ ...editing, host: event.target.value })}
                    placeholder={config.value.defaultHost} spellCheck={false} autoCapitalize="off" />
                  <p className="hint">Use one name ending in .localhost or .test.</p>
                </div>
                {editing.handler !== "static" && <div className="field">
                  <label htmlFor="site-service">Service</label>
                  <select id="site-service" className="input" value={editing.service} onChange={(event) => change({ ...editing, service: event.target.value })} required>
                    <option value="">Choose a service</option>
                    {targets.map((target) => <option key={target.id} value={target.id}>
                      {target.id} · {target.port ? `port ${target.port}` : "automatic port"}
                    </option>)}
                  </select>
                  {!targets.length && <button type="button" className="btn" onClick={onAddService}>Configure a compatible service</button>}
                  {selectedTarget?.port === 0 && !targetRunning && <p className="hint">Start the service before applying its automatic port to Apache.</p>}
                </div>}
                {editing.handler !== "proxy" && <div className="field">
                  <label htmlFor="site-root">Document root</label>
                  <input id="site-root" className="input mono" value={editing.root} onChange={(event) => change({ ...editing, root: event.target.value })}
                    placeholder="public" required />
                  <p className="hint">Enter an existing directory relative to this project.</p>
                </div>}
              </>}
              <div className="site-actions">
                <button className="btn" type="submit" disabled={!changed || conflict || config.loading}>Save configuration</button>
                {changed && <button className="btn ghost" type="button" onClick={() => change(saved)}>Reset changes</button>}
              </div>
            </fieldset>
          </form>}
          {saved && <p className="hint">Saved route <span className="mono">{saved.host}</span></p>}
          {changed && <p className="hint">Save your changes before publishing.</p>}
          <div className="site-actions">
            {publishNeeded && <button className="btn primary" type="button" disabled={!frontReady || changed || conflict || config.loading || !!config.error}
              onClick={publish}>{published ? "Apply saved route" : "Publish saved route"}</button>}
            {published && <ConfirmAction key={published.host} label="Unpublish" confirmLabel="Confirm unpublish"
              consequence={`${published.host} will stop serving. ${(front?.sites.length ?? 0) > 1
                ? "Apache restarts its remaining published sites." : "Apache stops when its last site is unpublished."} The saved site configuration stays in the project.`}
              disabled={!frontReady} onConfirm={() => frontAction(() => api.unpublish(projectId), "Site unpublished.")} />}
          </div>
          {states.save?.error && <p className="action-error" role="alert">{states.save.error}</p>}
        </section>

        <div>
          <section className="project-panel" aria-labelledby="site-published-heading">
            <div className="project-panel-heading">
              <h3 id="site-published-heading">Published site</h3>
              <span className={published && front?.state === "running" ? "pill pos" : "pill"}>
                {!front ? "Status unavailable" : published ? front.state === "running" ? "Published" : "Apache offline" : "Unpublished"}
              </span>
            </div>
            {published ? <>
              <dl className="site-values">
                <div><dt>Route</dt><dd>{handlers.get(published.mode) ?? published.mode}</dd></div>
                {published.serviceId && <div><dt>Service</dt><dd className="mono">{published.serviceId}</dd></div>}
                {published.documentRoot && <div><dt>Document root</dt><dd className="mono">{published.documentRoot}</dd></div>}
              {(published.mode !== "static" || published.upstream !== published.documentRoot) &&
                <div><dt>Active target</dt><dd className="mono">{published.upstream}</dd></div>}
              </dl>
              <div className="site-links">
                {[["HTTP", published.httpUrl], ["HTTPS", published.httpsUrl]].map(([protocol, url]) => (
                  <button key={protocol} className="site-url mono" type="button" aria-label={`Open ${protocol} site at ${url}`}
                    disabled={!frontReady || front?.state !== "running"}
                    onClick={() => void run("open", () => api.openSite(url))}>{url}</button>
                ))}
              </div>
              {(published.host.endsWith(".test") || !front?.resolvesLocalhost) &&
                <p className="hint">This hostname may need a hosts entry. <button type="button" className="btn ghost" onClick={() => onWebSettings("web-hosts-heading")}>Open Web settings</button></p>}
              {published.routeChanged && <p className="hint">The service port changed. Apply the saved site to route to the current port.</p>}
              {config.value && !matchesPublished && <p className="hint">
                {saved ? "The saved configuration differs from the published route." : "The published route remains active until you unpublish it."}
              </p>}
            </> : front ? <p className="hint">{saved ? "The saved route is ready to publish." : "Save a site configuration to publish it on the local Apache server."}</p>
              : !enabled ? <p className="hint">Connect to the engine to see the published route.</p>
              : frontError ? <div className="notice" role="alert">
                <span>Could not load Apache status. {frontError}</span>
                <button type="button" className="btn" onClick={refreshFront}>Retry Apache status</button>
              </div> : <p className="hint" role="status">Loading Apache status…</p>}
            {states.front?.error && <p className="action-error" role="alert">{states.front.error}</p>}
            {states.open?.error && <p className="action-error" role="alert">{states.open.error}</p>}
          </section>

          <section className="project-panel site-apache" aria-labelledby="site-apache-heading">
            <h3 id="site-apache-heading">Shared Apache</h3>
            {front && <>
              <dl className="site-values">
                <div><dt>Status</dt><dd>{front.state}</dd></div>
                <div><dt>HTTP port</dt><dd className="mono">{front.httpPort}</dd></div>
                <div><dt>HTTPS port</dt><dd className="mono">{front.httpsPort}</dd></div>
              </dl>
              {front.sites.length > 0 && <>
                <p className="hint">Changing a publication restarts Apache and briefly interrupts its published sites.</p>
                <button className="btn" type="button" onClick={() => onWebSettings("front-ports-heading")}>Manage shared Apache</button>
              </>}
            </>}
          </section>
        </div>
      </div>
      {busy && <p className="hint" role="status">{states.save?.pending ? "Saving site configuration…" : "Updating Apache…"}</p>}
      {message && <p className="hint" role="status">{message}</p>}
    </div>
  );
}
