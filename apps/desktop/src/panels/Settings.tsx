import { useEffect, useRef, useState } from "react";
import { api, type Front, type Status } from "../api";
import { useAction } from "../useAction";
import { useResource } from "../useResource";
import { WebSettings } from "./WebSettings";
import { SettingsData } from "./SettingsData";
import { SettingsAbout } from "./SettingsAbout";
import "./settings.css";

const tabs = ["General", "Web", "Data", "About"] as const;
export type SettingsTab = typeof tabs[number];

async function loadSettings() {
  const [name, editor, background] = await Promise.all([
    api.setting("display_name"),
    api.setting("editor_command"),
    api.setting("background_mode"),
  ]);
  return { name: name ?? "", editor: editor || "code", background: background === "on" };
}

export function Settings({
  desktop,
  engineId,
  front,
  frontError,
  onFront,
  refreshFront,
  native,
  status,
  onPackagesChanged,
  tab,
  onTab,
}: {
  desktop: boolean;
  engineId: number | null;
  front: Front | null;
  frontError: string;
  onFront: (front: Front) => void;
  refreshFront: () => void;
  native: boolean;
  status: Status | undefined;
  onPackagesChanged: () => void;
  tab: SettingsTab;
  onTab: (tab: SettingsTab) => void;
}) {
  const buttons = useRef<(HTMLButtonElement | null)[]>([]);
  return <>
    <div className="workspace-tabs" role="tablist" aria-label="Settings sections">
      {tabs.map((item, index) => (
        <button key={item} id={`settings-tab-${item}`} ref={(button) => { buttons.current[index] = button; }}
          type="button" role="tab" aria-selected={tab === item} aria-controls={`settings-panel-${item}`}
          tabIndex={tab === item ? 0 : -1} onClick={() => onTab(item)}
          onKeyDown={(event) => {
            const target = event.key === "ArrowLeft" ? (index - 1 + tabs.length) % tabs.length
              : event.key === "ArrowRight" ? (index + 1) % tabs.length
              : event.key === "Home" ? 0 : event.key === "End" ? tabs.length - 1 : undefined;
            if (target === undefined) return;
            event.preventDefault();
            onTab(tabs[target]);
            buttons.current[target]?.focus();
          }}>{item}</button>
      ))}
    </div>
    <div id="settings-panel-General" role="tabpanel" tabIndex={0} aria-labelledby="settings-tab-General" hidden={tab !== "General"}>
      <GeneralSettings desktop={desktop} engineId={engineId} />
    </div>
    <div id="settings-panel-Web" role="tabpanel" tabIndex={0} aria-labelledby="settings-tab-Web" hidden={tab !== "Web"}>
      <WebSettings key={engineId} enabled={desktop} front={front} frontError={frontError} onFront={onFront} refreshFront={refreshFront} />
    </div>
    <div id="settings-panel-Data" role="tabpanel" tabIndex={0} aria-labelledby="settings-tab-Data" hidden={tab !== "Data"}>
      {tab === "Data" && <SettingsData key={engineId} enabled={desktop} engineId={engineId} onPackagesChanged={onPackagesChanged} />}
    </div>
    <div id="settings-panel-About" role="tabpanel" tabIndex={0} aria-labelledby="settings-tab-About" hidden={tab !== "About"}>
      {tab === "About" && <SettingsAbout native={native} status={status} />}
    </div>
  </>;
}

function GeneralSettings({
  desktop,
  engineId,
}: {
  desktop: boolean;
  engineId: number | null;
}) {
  const resource = useResource(loadSettings, { enabled: desktop, identity: engineId });
  const { states, run } = useAction();
  const [name, setName] = useState("");
  const [editor, setEditor] = useState("code");
  const [background, setBackground] = useState(false);
  const [saved, setSaved] = useState(false);
  const settings = resource.value;
  const preserveDraft = useRef(false);
  const draft = { name, editor: editor.trim() || "code", background };
  const changed = Boolean(settings && (draft.name !== settings.name || draft.editor !== settings.editor || draft.background !== settings.background));
  const editable = desktop && settings !== undefined && !resource.loading && !resource.error && !states.save?.pending;

  useEffect(() => {
    if (!settings) return;
    if (preserveDraft.current) { preserveDraft.current = false; return; }
    setName(settings.name);
    setEditor(settings.editor);
    setBackground(settings.background);
  }, [settings]);

  useEffect(() => { if (changed) setSaved(false); }, [changed]);

  return (
    <>
      {resource.loading ? <p role="status" className="hint">Loading settings…</p> : null}
      {resource.error ? <div className="notice" role="alert">
        <span>{resource.error}</span>
        <button type="button" className="btn" disabled={!desktop || resource.loading} onClick={resource.refresh}>Retry settings</button>
      </div> : null}
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (!editable || !changed || !settings) return;
          setSaved(false);
          void run("save", async () => {
            const writes = [
              draft.name !== settings.name && api.putSetting("display_name", draft.name),
              draft.editor !== settings.editor && api.putSetting("editor_command", draft.editor),
              draft.background !== settings.background && api.putSetting("background_mode", draft.background ? "on" : "off"),
            ].filter((write) => write !== false);
            const results = await Promise.allSettled(writes);
            const failure = results.find((result) => result.status === "rejected");
            if (failure?.status === "rejected") {
              try {
                const confirmed = await loadSettings();
                preserveDraft.current = true;
                resource.update(() => confirmed);
              } catch {
                // Keep the last confirmed settings and the draft available for retry.
              }
              throw failure.reason;
            }
            resource.update(() => draft);
            setSaved(true);
          });
        }}
      >
        <div className="settings-row">
          <div>
            <h2>Display name</h2>
            <p className="hint">The name this machine shows for the Stackyard window.</p>
          </div>
          <div className="settings-panel">
            <div className="field">
              <label htmlFor="display-name">Name</label>
              <input id="display-name" className="input" value={name} disabled={!editable} onChange={(event) => setName(event.target.value)} />
            </div>
          </div>
        </div>
        <div className="settings-row">
          <div>
            <h2>Editor</h2>
            <p className="hint">Open editor passes the selected scope or project root to this executable.</p>
          </div>
          <div className="settings-panel">
            <div className="field">
              <label htmlFor="editor-command">Command</label>
              <input id="editor-command" className="input" value={editor} disabled={!editable} onChange={(event) => setEditor(event.target.value)} />
            </div>
          </div>
        </div>
        <div className="settings-row">
          <div>
            <h2>Quit</h2>
            <p className="hint">Closing the window hides Stackyard in the tray. Quit stops managed projects unless this is on.</p>
          </div>
          <div className="settings-panel">
            <label className="switch-row">
              <span className="switch-title">Leave projects running when quitting</span>
              <input
                type="checkbox"
                className="switch"
                checked={background}
                disabled={!editable}
                onChange={(event) => setBackground(event.target.checked)}
              />
            </label>
          </div>
        </div>
        <div className="row">
          <button type="submit" className="btn primary" disabled={!editable || !changed}>
            Save
          </button>
          {saved && !changed ? <span className="hint" role="status">Saved</span> : null}
          {states.save?.error ? <span className="action-error" role="alert">Could not save all settings. {states.save.error} Use Save to retry.</span> : null}
        </div>
      </form>
    </>
  );
}
