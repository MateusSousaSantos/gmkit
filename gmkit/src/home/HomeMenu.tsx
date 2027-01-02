import { useState } from "react";
import { FolderOpen, Map as MapIcon, Plus, Users } from "lucide-react";
import type { HomeView } from "./Home";

interface Props {
  mapsDir: string;
  view: HomeView;
  onView(view: HomeView): void;
  onNewMap(name: string): void;
  onNewSession(name: string): void;
  onChangeFolder(): void;
}

const VIEWS = [
  ["maps", "Maps", MapIcon],
  ["sessions", "Sessions", Users],
] as const;

/** Home's left-side menu (design/home.md): which gallery, and actions that aren't about one card. */
export function HomeMenu({ mapsDir, view, onView, onNewMap, onNewSession, onChangeFolder }: Props) {
  const what = view === "maps" ? "map" : "session";

  return (
    <aside className="home-menu">
      <h2>GM Kit</h2>
      <nav className="home-views" aria-label="Gallery">
        {VIEWS.map(([id, label, Icon]) => (
          <button key={id} className={`home-menu-item ${id === view ? "on" : ""}`} aria-pressed={id === view} onClick={() => onView(id)}>
            <Icon size={16} />
            <span>{label}</span>
          </button>
        ))}
      </nav>
      <NewButton key={view} what={what} onNew={view === "maps" ? onNewMap : onNewSession} />

      <div className="home-menu-footer">
        <span className="home-menu-label">Maps folder</span>
        <span className="home-folder" title={mapsDir}>
          {mapsDir}
        </span>
        <button className="home-menu-item" onClick={onChangeFolder} title="Look for maps in another folder (nothing is moved)">
          <FolderOpen size={16} />
          <span>Change folder</span>
        </button>
      </div>
    </aside>
  );
}

/** "New map": its name is typed in place. */
function NewButton({ what, onNew }: { what: string; onNew(name: string): void }) {
  const [naming, setNaming] = useState(false);
  const [name, setName] = useState("");
  const cancel = () => {
    setName("");
    setNaming(false);
  };
  if (!naming)
    return (
      <button className="home-menu-item primary" onClick={() => setNaming(true)}>
        <Plus size={16} />
        <span>New {what}</span>
      </button>
    );
  return (
    <input
      className="home-menu-input"
      autoFocus
      placeholder={`${what[0].toUpperCase()}${what.slice(1)} name, then Enter`}
      value={name}
      onChange={(e) => setName(e.target.value)}
      onBlur={() => !name.trim() && cancel()}
      onKeyDown={(e) => {
        if (e.key === "Enter" && name.trim()) onNew(name.trim());
        if (e.key === "Escape") cancel();
      }}
    />
  );
}
