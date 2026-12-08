import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";

const sections = {
  projects: "Projects",
  components: "Components",
  databases: "Database instances",
  activity: "Activity",
  settings: "Settings",
};

export type Section = keyof typeof sections;

const sectionIds = Object.keys(sections) as Section[];
const compactLayout = "(max-width: 1100px)";
export const isMac = typeof navigator !== "undefined" && /Mac/.test(navigator.platform);
export const shortcutModifier = isMac ? "Command" : "Ctrl";
const shortcutAriaModifier = shortcutModifier === "Command" ? "Meta" : "Control";

export function Shell({
  section, onSelect, engineId, children,
}: {
  section: Section;
  onSelect: (section: Section) => void;
  engineId: number | null;
  children: ReactNode;
}) {
  const [menuOpen, setMenuOpen] = useState(false);
  const dialog = useRef<HTMLDivElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const previous = useRef({ section, menuOpen });

  useLayoutEffect(() => {
    const { section: oldSection, menuOpen: wasOpen } = previous.current;
    previous.current = { section, menuOpen };
    if (menuOpen) {
      dialog.current?.querySelector<HTMLButtonElement>('[aria-current="page"]')?.focus();
    } else if (oldSection !== section) {
      heading.current?.focus();
    } else if (wasOpen) {
      const target = toggle.current;
      if (target?.getClientRects().length) target.focus();
      else dialog.current?.querySelector<HTMLButtonElement>('[aria-current="page"]')?.focus();
    }
  }, [section, menuOpen]);

  useEffect(() => {
    const media = matchMedia(compactLayout);
    function resize(event: MediaQueryListEvent) {
      if (!event.matches) setMenuOpen(false);
    }
    media.addEventListener("change", resize);
    return () => media.removeEventListener("change", resize);
  }, []);

  useEffect(() => {
    function navigate(event: globalThis.KeyboardEvent) {
      const modifier = shortcutModifier === "Command"
        ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
      if (!modifier || event.altKey || event.defaultPrevented || event.repeat || event.isComposing) return;
      if (event.target instanceof HTMLElement && (event.target.isContentEditable
        || event.target.closest("input, textarea, select"))) return;
      const digit = /^Digit([1-5])$/.exec(event.code)?.[1];
      const destination = event.shiftKey && digit ? sectionIds[Number(digit) - 1]
        : !event.shiftKey && event.key === "," ? "settings" : undefined;
      if (!destination) return;
      event.preventDefault();
      setMenuOpen(false);
      onSelect(destination);
      if (!menuOpen && destination === section) heading.current?.focus();
    }
    window.addEventListener("keydown", navigate);
    return () => window.removeEventListener("keydown", navigate);
  }, [menuOpen, onSelect, section]);

  function menuKeys(event: KeyboardEvent<HTMLDivElement>) {
    if (!menuOpen) return;
    if (event.key === "Escape") {
      event.preventDefault();
      setMenuOpen(false);
    }
    if (event.key !== "Tab") return;
    const buttons = event.currentTarget.querySelectorAll("button");
    const first = buttons[0];
    const last = buttons[buttons.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  }

  return (
    <div className={section === "settings" ? "app settings-shell" : "app"}>
      <a href="#main" className="skip-link" inert={menuOpen}>Skip to main content</a>
      {menuOpen && <div className="menu-scrim" aria-hidden="true" onClick={() => setMenuOpen(false)} />}
      <div id="section-nav" ref={dialog} className={menuOpen ? "sidebar open" : "sidebar"}
        role={menuOpen ? "dialog" : undefined} aria-modal={menuOpen || undefined}
        aria-label={menuOpen ? "Stackyard menu" : undefined} onKeyDown={menuKeys}>
        <p className="brand">
          <svg className="mark" viewBox="0 0 18 14" aria-hidden="true">
            <rect x="0" y="0" width="18" height="2.5" rx="1" />
            <rect x="0" y="5.75" width="13" height="2.5" rx="1" />
            <rect x="0" y="11.5" width="8" height="2.5" rx="1" />
          </svg>
          Stackyard
        </p>
        <p className="scope">This machine</p>
        <nav aria-label="Sections">
          {sectionIds.map((id, index) => (
            <button
              key={id}
              type="button"
              className="nav-item"
              aria-current={section === id ? "page" : undefined}
              aria-keyshortcuts={`${shortcutAriaModifier}+Shift+${index + 1}${id === "settings" ? ` ${shortcutAriaModifier}+,` : ""}`}
              onClick={() => { onSelect(id); setMenuOpen(false); }}
            >
              {sections[id]}
            </button>
          ))}
        </nav>
        <button type="button" className="btn menu-close" onClick={() => setMenuOpen(false)}>Close</button>
        <p className="bottom" role="status">{engineId ? <>Engine <span className="mono">{engineId}</span></> : "Engine offline"}</p>
      </div>
      <header className="topbar" inert={menuOpen}>
        <button ref={toggle} type="button" className="btn menu-toggle" aria-haspopup="dialog" aria-expanded={menuOpen} aria-controls="section-nav"
          onClick={() => setMenuOpen(true)}>
          Menu
        </button>
        <h1 id="section-heading" ref={heading} tabIndex={-1}>{sections[section]}</h1>
      </header>
      <div className="sheet" inert={menuOpen}><main id="main" tabIndex={-1}>{children}</main></div>
    </div>
  );
}
