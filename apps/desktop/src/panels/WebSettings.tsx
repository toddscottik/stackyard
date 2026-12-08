import { useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { api, type Front, type WebChange, type WebReview } from "../api";
import { useAction } from "../useAction";
import { ConfirmAction } from "../ConfirmAction";
import "./webSettings.css";

type UpdateFront = (front: Front) => void;
type PortPair = { http: string; https: string };

function useWebReview(onFront: UpdateFront) {
  const { states, run } = useAction();
  const [previewed, setPreviewed] = useState<{ change: WebChange; review: WebReview } | null>(null);
  const [message, setMessage] = useState("");
  const [showError, setShowError] = useState(false);
  const action = states.change;
  function clear() {
    setPreviewed(null);
    setMessage("");
    setShowError(false);
  }
  function preview(change: WebChange) {
    void run("change", async () => {
      clear();
      setShowError(true);
      setPreviewed({ change, review: await api.previewWebChange(change) });
    });
  }
  function apply(success: string, after?: () => void) {
    if (!previewed) return;
    setShowError(true);
    void run("change", async () => {
      onFront(await api.applyWebChange(previewed.change, previewed.review.revision));
      setPreviewed(null);
      setMessage(success);
      after?.();
    });
  }
  return { review: previewed?.review, change: previewed?.change, message,
    pending: action?.pending, error: showError ? action?.error : "", clear, preview, apply };
}

function OperationStatus({ operation }: { operation: ReturnType<typeof useWebReview> }) {
  return <>
    {operation.pending ? <p className="hint" role="status">Working…</p> : null}
    {operation.message ? <p className="web-success" role="status">{operation.message}</p> : null}
    {operation.error ? <p className="action-error" role="alert">{operation.error}</p> : null}
  </>;
}

function ReviewBox({ title, heading, children }: { title: string; heading?: RefObject<HTMLHeadingElement | null>; children: ReactNode }) {
  return <section className="web-review" aria-label={title}>
    <h3 ref={heading} tabIndex={heading ? -1 : undefined}>{title}</h3>
    {children}
  </section>;
}

function Ports({ front, enabled, onFront }: { front: Front | null; enabled: boolean; onFront: UpdateFront }) {
  const operation = useWebReview(onFront);
  const restart = useAction();
  const active = { http: String(front?.httpPort ?? ""), https: String(front?.httpsPort ?? "") };
  const [draft, setDraft] = useState<PortPair | null>(null);
  const [previous, setPrevious] = useState<PortPair | null>(null);
  const next = draft ?? active;
  const changed = next.http !== active.http || next.https !== active.https;
  const change: WebChange = { kind: "ports", httpPort: Number(next.http), httpsPort: Number(next.https) };
  const detail = operation.review?.detail;
  const review = detail?.kind === "ports" ? detail : null;
  const busy = !enabled || !front || operation.pending || restart.states.apache?.pending;
  const validInput = (port: string) => /^[0-9]{1,5}$/.test(port) && Number(port) >= 1024 && Number(port) <= 65535;
  const valid = validInput(next.http) && validInput(next.https) && Number(next.http) !== Number(next.https);
  const currentReview = review && front?.httpPort === review.currentHttpPort && front.httpsPort === review.currentHttpsPort;

  return <section className="web-ports" aria-labelledby="front-ports-heading">
    <header className="web-ports-header">
      <div>
        <h2 id="front-ports-heading">Apache front ports</h2>
        <p className="hint">Published sites share these HTTP and HTTPS listeners on loopback.</p>
      </div>
      {front ? <span className="web-site-count">Apache {front.state} · {front.sites.length} {front.sites.length === 1 ? "published site" : "published sites"}</span> : null}
    </header>
    <div className="web-port-grid">
      {(["http", "https"] as const).map((protocol) => (
        <div className="web-port" key={protocol}>
          <div className="web-current-port">
            <span>{protocol.toUpperCase()}</span>
            <strong className="mono">{active[protocol] || "—"}</strong>
          </div>
          <div className="field">
            <label htmlFor={"front-port-" + protocol}>New {protocol.toUpperCase()} port</label>
            <input id={"front-port-" + protocol} className="input mono" inputMode="numeric" maxLength={5}
              value={next[protocol]} disabled={busy} onChange={(event) => {
                operation.clear();
                setDraft({ ...next, [protocol]: event.target.value });
              }} />
          </div>
        </div>
      ))}
    </div>
    <div className="row web-actions">
      <button type="button" className="btn primary" onClick={() => operation.preview(change)}
        disabled={busy || !changed || !valid}>Preview port change</button>
      {previous ? <button type="button" className="btn" disabled={busy} onClick={() => {
        setDraft(previous);
        operation.clear();
      }}>Use previous ports</button> : null}
      {!!front?.sites.length && <ConfirmAction label="Restart Apache" confirmLabel="Confirm Apache restart"
        consequence={front.restartImpact || "Restarting Apache interrupts every published site."} disabled={busy}
        onConfirm={() => void restart.run("apache", async () => onFront(await api.restartFront()))} />}
    </div>
    {changed && !valid && <p className="hint">Choose two different ports between 1024 and 65535.</p>}
    {restart.states.apache?.pending && <p className="hint" role="status">Restarting shared Apache…</p>}
    {restart.states.apache?.error && <p className="action-error" role="alert">Apache could not restart. {restart.states.apache.error}</p>}
    {review ? <ReviewBox title="Port change preview">
      <p className="mono">HTTP {review.currentHttpPort} → {review.httpPort} · HTTPS {review.currentHttpsPort} → {review.httpsPort}</p>
      <p>{review.reload
        ? "Apache restarts to use the new ports. Active requests may be interrupted."
        : "The next Apache start will use the new ports."}
        {review.siteCount > 0 ? " Published site URLs will change." : ""}</p>
      {!currentReview ? <p className="action-error" role="status">The current ports changed. Preview again.</p> : null}
      <button type="button" className="btn primary" disabled={busy || !currentReview}
        onClick={() => operation.apply("Ports updated.", () => {
          setPrevious({ http: String(review.currentHttpPort), https: String(review.currentHttpsPort) });
          setDraft(null);
        })}>Apply port change</button>
    </ReviewBox> : null}
    <OperationStatus operation={operation} />
  </section>;
}

type FileChange = Exclude<WebChange, { kind: "ports" }>;

function FileControls({ name, enabled, copy, onCopy, selected, choose, copyLabel, systemLabel,
  pickerLabel, changePickerLabel, actions, onPreview }: {
  name: string;
  enabled: boolean;
  copy: boolean;
  onCopy: (copy: boolean) => void;
  selected: string | null;
  choose: () => void;
  copyLabel: string;
  systemLabel: string;
  pickerLabel: string;
  changePickerLabel: string;
  actions: readonly [string, string];
  onPreview: (remove: boolean, button: HTMLButtonElement) => void;
}) {
  const cannotPreview = !enabled || (copy && !selected);
  return <>
    <fieldset className="web-destinations" disabled={!enabled}>
      <legend>Destination</legend>
      <label><input type="radio" name={name} checked={!copy} onChange={() => onCopy(false)} />{systemLabel}</label>
      <label><input type="radio" name={name} checked={copy} onChange={() => onCopy(true)} />{copyLabel}</label>
    </fieldset>
    {copy && <div className="web-destination">
      <button type="button" className="btn" disabled={!enabled} onClick={choose}>{selected ? changePickerLabel : pickerLabel}</button>
      {selected && <p className="hint mono">{selected}</p>}
    </div>}
    <div className="row web-actions web-file-actions">
      <button type="button" className="btn" disabled={cannotPreview}
        onClick={(event) => onPreview(false, event.currentTarget)}>{actions[0]}</button>
      <button type="button" className="btn" disabled={cannotPreview}
        onClick={(event) => onPreview(true, event.currentTarget)}>{actions[1]}</button>
    </div>
  </>;
}

function useFileReview(pick: () => Promise<string | null>, onFront: UpdateFront) {
  const operation = useWebReview(onFront);
  const picker = useAction();
  const [copy, setCopy] = useState(false);
  const [path, setPath] = useState<string | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const active = document.activeElement;
    if (operation.review && heading.current?.getClientRects().length && (active === trigger.current || active === document.body)) {
      heading.current.focus({ preventScroll: true });
      heading.current.parentElement?.scrollIntoView({ block: "nearest" });
    }
  }, [operation.review]);

  function returnFocus() {
    const active = document.activeElement;
    const insideReview = active === document.body || heading.current?.parentElement?.contains(active);
    requestAnimationFrame(() => {
      if (insideReview && (document.activeElement === active || document.activeElement === document.body)
        && trigger.current?.getClientRects().length) trigger.current.focus();
    });
  }

  return {
    operation, copy, path, heading,
    preview: (change: FileChange, button: HTMLButtonElement) => {
      trigger.current = button;
      operation.preview(change);
    },
    close: () => { operation.clear(); returnFocus(); },
    apply: (success: string) => operation.apply(success, returnFocus),
    controls: {
      copy, selected: path,
      onCopy: (value: boolean) => { setCopy(value); operation.clear(); },
      choose: () => void picker.run("pick", async () => {
        const chosen = await pick();
        if (chosen) {
          setPath(chosen);
          operation.clear();
        }
      }),
    },
    pickerError: copy ? picker.states.pick?.error : "",
    busy: operation.pending || picker.states.pick?.pending,
  };
}

function Hosts({ enabled, onFront }: { enabled: boolean; onFront: UpdateFront }) {
  const file = useFileReview(api.pickHostsFile, onFront);
  const requested = file.operation.change;
  const remove = requested?.kind === "hosts" && requested.remove;
  const detail = file.operation.review?.detail;
  const review = detail?.kind === "hosts" ? detail : null;
  const changes = Boolean(review && (review.added.length > 0 || review.removed.length > 0));

  return <section className="web-file" aria-labelledby="web-hosts-heading">
    <h2 id="web-hosts-heading">Hosts entries</h2>
    <p className="hint">Map published hostnames to 127.0.0.1.</p>
    <FileControls {...file.controls} name="hosts-destination" enabled={enabled && !file.busy} systemLabel="System hosts file"
      copyLabel="Hosts file copy" actions={["Preview sync", "Preview removal"]} pickerLabel="Choose file…" changePickerLabel="Change file…"
      onPreview={(remove, button) => file.preview({ kind: "hosts", path: file.copy ? file.path : null, remove }, button)} />
    {file.pickerError && <p className="action-error" role="alert">{file.pickerError}</p>}
    {review && <ReviewBox title={remove ? "Hosts entries to remove" : "Hosts entries to sync"} heading={file.heading}>
      <p className="mono path">{review.path}</p>
      {review.conflicts.length ? <p className="action-error">Existing non-loopback entries were kept for {review.conflicts.join(", ")}.</p> : null}
      {review.removed.length ? <><p>Remove these lines</p><pre>{review.removed.join("\n")}</pre></> : null}
      {review.added.length ? <><p>Add these lines</p><pre>{review.added.join("\n")}</pre></> : null}
      {!changes ? <p>No hosts changes needed.</p>
        : review.system && <p>Apply the lines above in an editor with permission to modify the system hosts file.</p>}
      <div className="row web-actions">
        {changes && !review.system && <button type="button" className="btn primary" disabled={!enabled || file.busy}
          onClick={() => file.apply("Hosts file updated.")}>Apply to hosts copy</button>}
        <button type="button" className="btn ghost" disabled={file.busy} onClick={file.close}>Close preview</button>
      </div>
    </ReviewBox>}
    <OperationStatus operation={file.operation} />
  </section>;
}

function Certificate({ enabled, onFront }: { enabled: boolean; onFront: UpdateFront }) {
  const file = useFileReview(api.pickCertificateDirectory, onFront);

  const detail = file.operation.review?.detail;
  const review = detail?.kind === "certificate" ? detail : null;
  const windows = /Windows/i.test(navigator.userAgent);
  const manager = windows ? "Certificate Manager (certmgr.msc)" : "Keychain Access";
  const store = windows ? "Current User → Trusted Root Certification Authorities" : "login keychain";
  const fingerprint = windows ? review?.thumbprint : review?.sha256.match(/.{2}/g)?.join(":");
  const identity = windows ? "Thumbprint" : "SHA-256 fingerprint";

  return <section className="web-file" aria-labelledby="web-certificate-heading">
    <h2 id="web-certificate-heading">Local HTTPS certificate</h2>
    <p className="hint">Trust the Stackyard CA or copy it for testing.</p>
    <FileControls {...file.controls} name="certificate-destination" enabled={enabled && !file.busy} systemLabel="User trust store"
      copyLabel="Test folder" actions={file.copy ? ["Preview copy", "Preview copy removal"] : ["Review trust setup", "Review trust removal"]}
      pickerLabel="Choose folder…" changePickerLabel="Change folder…"
      onPreview={(remove, button) => file.preview({ kind: "certificate", directory: file.copy ? file.path : null, remove }, button)} />
    {file.pickerError && <p className="action-error" role="alert">{file.pickerError}</p>}
    {review && <ReviewBox heading={file.heading} title={review.directory
      ? review.remove ? "Certificate copy removal" : "Certificate copy preview"
      : review.remove ? "Remove certificate trust" : "Set up certificate trust"}>
      <p>Public certificate</p>
      <p className="path mono">{review.caPath}</p>
      <p>{identity}</p>
      <p className="path mono">{fingerprint}</p>
      {review.directory ? <>
        <p>Folder copies are for testing. Browser trust is managed in the operating system.</p>
        {review.changedFiles.length ? <pre>{review.changedFiles.join("\n")}</pre>
          : <p>{review.remove ? "There is no Stackyard certificate copy in this folder." : "This folder already has the verified Stackyard copy."}</p>}
      </> : <>
        <p>Open {manager} and select {store}.</p>
        {review.remove
          ? <p>Open the Stackyard CA entry, verify its {identity.toLowerCase()} above, then remove that certificate.</p>
          : windows
            ? <p>Inspect the public certificate and verify its thumbprint before importing it into this store.</p>
            : <p>Import the public certificate above and open it. Verify the SHA-256 fingerprint, then set Secure Sockets Layer (SSL) to Always Trust.</p>}
      </>}
      <div className="row web-actions">
        {review.directory && review.changedFiles.length > 0 && <button type="button" className="btn primary" disabled={!enabled || file.busy}
          onClick={() => file.apply(review.remove ? "Certificate copy removed." : "Certificate copied.")}>
          {review.remove ? "Remove certificate copy" : "Copy certificate"}
        </button>}
        <button type="button" className="btn ghost" disabled={file.busy} onClick={file.close}>Close preview</button>
      </div>
    </ReviewBox>}
    <OperationStatus operation={file.operation} />
  </section>;
}

export function WebSettings({ enabled, front, frontError, onFront, refreshFront }: {
  enabled: boolean;
  front: Front | null;
  frontError: string;
  onFront: UpdateFront;
  refreshFront: () => void;
}) {
  return <div className="web-settings">
    {enabled && frontError ? <div className="notice" role="alert">
      <span>Could not load Apache status. {frontError}</span>
      <button type="button" className="btn" onClick={refreshFront}>Retry</button>
    </div> : enabled && !front ? <p className="hint" role="status">Loading Apache status…</p> : null}
    <Ports front={front} enabled={enabled} onFront={onFront} />
    <div className="web-files">
      <Hosts enabled={enabled} onFront={onFront} />
      <Certificate enabled={enabled} onFront={onFront} />
    </div>
  </div>;
}
