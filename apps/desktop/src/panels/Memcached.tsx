import { useState } from "react";
import { api, type CacheInstance, type Installed, type MemcachedProbe } from "../api";
import { useAction } from "../useAction";
import { ConfirmAction } from "../ConfirmAction";
import { useResource } from "../useResource";

function portNumber(input: string, minimum: number) {
  const port = Number(input);
  return /^\d+$/.test(input) && port >= minimum && port <= 65535 ? port : null;
}

export function Memcached({ enabled, visible, engineId, packages, onRefresh }: {
  enabled: boolean;
  visible: boolean;
  engineId: number | null;
  packages: Installed[];
  onRefresh: () => void;
}) {
  const cache = useResource(api.caches, { enabled: enabled && visible, identity: engineId, pollMs: 3000 });
  const { states, run } = useAction();
  const [packageId, setPackageId] = useState("");
  const [localPort, setLocalPort] = useState("0");
  const [confirmForget, setConfirmForget] = useState("");
  const [address, setAddress] = useState("127.0.0.1");
  const [externalPort, setExternalPort] = useState("11211");
  const [probe, setProbe] = useState<MemcachedProbe | null>(null);
  const choices = packages.filter((item) => item.kind === "server" && item.name === "memcached"
    && (item.source === "existing" || cache.value?.managedAvailable));
  const selected = choices.find((item) => item.id === packageId) ?? choices[0];
  const createPort = portNumber(localPort, 0);
  const validLocalPort = createPort !== null && (createPort === 0 || createPort >= 1024);
  const probePort = portNumber(externalPort, 1);
  const mutation = states.cache;
  const probing = states.probe?.pending;
  const disabled = !enabled || !!mutation?.pending || !cache.value || !!cache.error;

  function mutate(operation: () => Promise<CacheInstance[]>, referencesChanged = false) {
    void run("cache", async () => {
      setConfirmForget("");
      try {
        const instances = await operation();
        cache.update((current) => ({ managedAvailable: current?.managedAvailable ?? false, instances }));
      } finally {
        // A failed start may leave a registered instance with a failure detail.
        cache.refresh();
        if (referencesChanged) onRefresh();
      }
    });
  }

  return <section className="pane" aria-labelledby="memcached-heading">
    <h2 id="memcached-heading" tabIndex={-1}>Memcached</h2>
    <section className="component-group" aria-labelledby="cache-local-heading">
      <h3 id="cache-local-heading">Local instances</h3>
      <p className="hint">Stackyard runs these instances on loopback. Stopping an instance discards its cached values.</p>
      {!enabled && <p className="empty">Connect to the engine to manage local instances.</p>}
      {cache.loading && !cache.value && <p className="hint" role="status">Loading local instances…</p>}
      {cache.error && <p className="error" role="alert">{cache.error}{" "}
        <button type="button" className="btn" disabled={!enabled || cache.loading} onClick={cache.refresh}>Retry</button>
      </p>}
      {cache.value?.managedAvailable === false && <p className="hint">The catalog has no approved Memcached server for this platform.</p>}
      {cache.value?.instances.length === 0 && !cache.error && <p className="empty">{choices.length
        ? "Choose a server package below to create a local instance."
        : "Check a running Memcached endpoint below."}</p>}
      <ul className="slips" aria-label="Local Memcached instances">
        {cache.value?.instances.map((instance) => {
          const pkg = choices.find((item) => item.id === instance.package_id);
          const stopped = instance.state === "stopped";
          const failed = instance.state === "failed";
          const running = instance.state === "running";
          return <li className="component-entry" key={instance.id}>
            <div className="component-entry-heading">
              <strong className="mono">{instance.port ? `127.0.0.1:${instance.port}` : "Automatic port"}</strong>
              <span className={`pill${running ? " pos" : failed || instance.state === "orphaned" ? " neg" : ""}`}>{instance.state}</span>
            </div>
            <p className="hint">{instance.id} · {pkg ? `Memcached ${pkg.version} (${pkg.source})` : instance.package_id}</p>
            {instance.detail && <p className="hint">{instance.detail}</p>}
            <div className="row component-actions">
              {(stopped || failed) && <button type="button" className="btn" disabled={disabled} onClick={() => mutate(() => api.startCache(instance.id))}>{failed ? "Retry start" : "Start"}</button>}
              {running && <ConfirmAction label="Stop" confirmLabel="Stop and clear cache" disabled={disabled}
                consequence={`Stopping ${instance.id} disconnects its clients and discards its cached values.`}
                onConfirm={() => mutate(() => api.stopCache(instance.id))} />}
              {failed && <button type="button" className="btn" disabled={disabled}
                onClick={() => mutate(() => api.stopCache(instance.id))}>Mark stopped</button>}
              {instance.state === "orphaned" && <p className="hint">Wait for the recorded process to exit before managing this instance.</p>}
              {stopped && (confirmForget === instance.id ? <>
                <span className="component-confirm">Remove this instance record?</span>
                <button type="button" className="btn" disabled={disabled} onClick={() => mutate(() => api.forgetCache(instance.id), true)}>Confirm forget</button>
                <button type="button" className="btn" disabled={disabled} onClick={() => setConfirmForget("")}>Cancel</button>
              </> : <button type="button" className="btn" disabled={disabled} onClick={() => setConfirmForget(instance.id)}>Forget</button>)}
            </div>
          </li>;
        })}
      </ul>
      {selected && <form onSubmit={(event) => {
        event.preventDefault();
        if (!disabled && validLocalPort) mutate(() => api.createCache(selected.id, createPort), true);
      }}>
        <div className="field">
          <label htmlFor="cache-package">Server package</label>
          <select id="cache-package" className="input" value={selected.id} disabled={disabled} onChange={(event) => setPackageId(event.target.value)}>
            {choices.map((item) => <option key={item.id} value={item.id}>Memcached {item.version} · {item.source}</option>)}
          </select>
        </div>
        <div className="field">
          <label htmlFor="cache-local-port">Loopback port</label>
          <input id="cache-local-port" className="input" inputMode="numeric" value={localPort} disabled={disabled}
            aria-describedby="cache-port-help" aria-invalid={!validLocalPort} onChange={(event) => setLocalPort(event.target.value)} />
          <p id="cache-port-help" className="hint">Use 0 for an automatic port or choose 1024–65535.</p>
        </div>
        <button type="submit" className="btn" disabled={disabled || !validLocalPort}>Create and start</button>
      </form>}
      {cache.value?.managedAvailable && !selected && <p className="hint">Install Memcached from Servers to create a local instance.</p>}
      {mutation?.pending && <p className="hint" role="status">Updating local instances…</p>}
      {mutation?.error && <p className="error" role="alert">{mutation.error}</p>}
    </section>
    <section className="component-group" aria-labelledby="cache-endpoint-heading">
      <h3 id="cache-endpoint-heading">Check an endpoint</h3>
      <p className="hint">Check a running server you control. The probe writes, reads and removes a temporary cache entry.</p>
      <form onSubmit={(event) => {
        event.preventDefault();
        if (!enabled || probing || !address.trim() || probePort === null) return;
        void run("probe", async () => {
          setProbe(null);
          setProbe(await api.probeMemcached(address.trim(), probePort));
        });
      }}>
        <div className="component-endpoint-fields">
          <div className="field">
            <label htmlFor="cache-address">IP address</label>
            <input id="cache-address" className="input" value={address} disabled={!enabled || probing}
              onChange={(event) => { setAddress(event.target.value); setProbe(null); }} />
          </div>
          <div className="field">
            <label htmlFor="cache-external-port">Port</label>
            <input id="cache-external-port" className="input" inputMode="numeric" value={externalPort} disabled={!enabled || probing}
              aria-invalid={probePort === null} onChange={(event) => { setExternalPort(event.target.value); setProbe(null); }} />
          </div>
        </div>
        <button type="submit" className="btn" disabled={!enabled || probing || !address.trim() || probePort === null}>
          {probing ? "Checking endpoint…" : "Check endpoint"}
        </button>
      </form>
      {probe && <p className="hint" role="status">
        Memcached {probe.version} · {probe.roundtrip_verified && probe.cleanup_verified ? "Set, get and cleanup verified." : "Probe did not verify the complete round trip."}
      </p>}
      {states.probe?.error && <p className="error" role="alert">{states.probe.error}</p>}
    </section>
  </section>;
}
