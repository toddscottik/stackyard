import { useEffect, useRef, useState } from "react";
import { api, errorText, type Logs as LogChunk, type Service } from "../api";
import { useAction } from "../useAction";

const MAX_OUTPUT_CHARS = 160_000;
const POLL_MS = 700;

/** Service log viewer. Mount with a project-key so project changes discard its cursor. */
export function Logs({
  projectId,
  services,
  serviceTarget,
  enabled,
}: {
  projectId: string;
  services: Service[];
  serviceTarget?: string;
  enabled: boolean;
}) {
  const [serviceId, setServiceId] = useState(serviceTarget ?? services[0]?.id ?? "");
  const [text, setText] = useState("");
  const [paused, setPaused] = useState(false);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [readSelection, setReadSelection] = useState("");
  const { states, run } = useAction();
  const cursor = useRef<{ offset: number; generation: string | null }>({ offset: 0, generation: null });
  const inFlight = useRef(false);
  const pollVersion = useRef(0);
  const outputRef = useRef<HTMLPreElement>(null);
  const selection = services.some((service) => service.id === serviceId) ? serviceId : services[0]?.id ?? "";
  useEffect(() => { if (serviceTarget) setServiceId(serviceTarget); }, [serviceTarget]);
  const selected = services.find((service) => service.id === selection);

  useEffect(() => {
    cursor.current = { offset: 0, generation: null };
    setText("");
    setError("");
    setReadSelection("");
  }, [projectId, selection]);

  useEffect(() => {
    if (enabled && !paused && outputRef.current) {
      outputRef.current.scrollTop = outputRef.current.scrollHeight;
    }
  }, [enabled, paused, text]);

  useEffect(() => {
    if (!enabled || paused || !selection) return;
    let cancelled = false;
    let timer: number | undefined;
    let idleAfterExit = 0;
    const version = ++pollVersion.current;
    const current = () => !cancelled && version === pollVersion.current;

    const poll = async () => {
      if (!current()) return;
      // An invoke from the previous service/state effect may still be in
      // flight. Let it settle before issuing the newest cursor request.
      if (inFlight.current) {
        timer = window.setTimeout(() => void poll(), 100);
        return;
      }
      inFlight.current = true;
      setLoading(true);
      try {
        const before = cursor.current;
        const chunk: LogChunk & { generation: string; reset: boolean } = await api.followLogs(
          projectId,
          selection,
          before.offset,
          before.generation,
        );
        if (!current()) return;
        cursor.current = { offset: chunk.nextOffset, generation: chunk.generation };
        setReadSelection(selection);
        setText((previous) => {
          const combined = chunk.reset ? chunk.text : previous + chunk.text;
          return combined.length > MAX_OUTPUT_CHARS ? combined.slice(-MAX_OUTPUT_CHARS) : combined;
        });
        setError("");
        if (selected && !["starting", "running", "orphaned"].includes(selected.state)) {
          idleAfterExit = chunk.text.length === 0 ? idleAfterExit + 1 : 0;
        } else {
          idleAfterExit = 0;
        }
        // A few quiet reads after exit catch bytes flushed just after process
        // state changed; then keep the last output without polling indefinitely.
        if (idleAfterExit < 4) timer = window.setTimeout(() => void poll(), POLL_MS);
      } catch (err) {
        if (current()) {
          setError(errorText(err));
          timer = window.setTimeout(() => void poll(), 1_500);
        }
      } finally {
        inFlight.current = false;
        if (current()) setLoading(false);
      }
    };
    void poll();
    return () => {
      cancelled = true;
      if (pollVersion.current === version) pollVersion.current += 1;
      if (timer !== undefined) window.clearTimeout(timer);
    };
  }, [enabled, paused, projectId, selection, selected?.state]);

  return (
    <section id={text ? undefined : "service-log-output"} tabIndex={text ? undefined : -1} className="block" aria-label="Service logs">
      <div className="row">
        <div className="field">
          <label htmlFor="log-service">Service</label>
          <select id="log-service" className="input" value={selection} onChange={(event) => setServiceId(event.target.value)} disabled={services.length === 0}>
            {services.length === 0 ? <option value="">No services</option> : null}
            {services.map((service) => <option key={service.id} value={service.id}>{service.id}</option>)}
          </select>
        </div>
        <button type="button" className="btn" disabled={!enabled || !selection} onClick={() => setPaused((value) => !value)}>
          {paused ? "Resume following" : "Pause following"}
        </button>
        <button type="button" className="btn" disabled={!enabled || states.folder?.pending}
          onClick={() => void run("folder", () => api.openProject(projectId, "log_folder"))}>Open log folder</button>
      </div>
      {states.folder?.error ? <p className="action-error" role="alert">{states.folder.error}</p> : null}
      {selected && <p className="hint">{selected.runtime || "service"} · {selected.state}</p>}
      {text && <p className="hint">Application output can contain credentials. Review it before sharing.</p>}
      {error && enabled && !paused ? <p className="error" role="alert">Could not read logs for {selection}. {error} Retrying…</p> : null}
      {selection && (loading || readSelection !== selection) && enabled && !paused && !text && !error &&
        <p className="hint" role="status">Reading logs for {selection}…</p>}
      {!enabled && <p className="hint">Reconnect to the engine to follow logs.</p>}
      {paused && enabled && <p className="hint">Following is paused. Resume following to read new output.</p>}
      {text ? <pre id="service-log-output" ref={outputRef} className="output" tabIndex={0} aria-label={`${selection} service log`}>{text}</pre> :
        enabled && !paused && !loading && !error && (!selection || readSelection === selection) && <p className="empty">{selected
          ? selected.state === "stopped" ? `Start the project to capture output from ${selection}.` : `${selection} has produced no output yet.`
          : "This project has no services to log."}</p>}
    </section>
  );
}
