import { useState } from "react";
import { FolderOpen, Play, Plus } from "lucide-react";

interface Props {
  mapsDir: string;
  onNewMap(name: string): void;
  onChangeFolder(): void;
}

/** Home's left-side menu (design/home.md): actions that aren't about one map. More land here later. */
export function HomeMenu({ mapsDir, onNewMap, onChangeFolder }: Props) {
  const [naming, setNaming] = useState(false);
  const [name, setName] = useState("");
  const cancel = () => {
    setName("");
    setNaming(false);
  };

  return (
    <aside className="home-menu">
      <h2>GM Kit</h2>
      {naming ? (
        <input
          className="home-menu-input"
          autoFocus
          placeholder="Map name, then Enter"
          value={name}
          onChange={(e) => setName(e.target.value)}
          onBlur={() => !name.trim() && cancel()}
          onKeyDown={(e) => {
            if (e.key === "Enter" && name.trim()) onNewMap(name.trim());
            if (e.key === "Escape") cancel();
          }}
        />
      ) : (
        <button className="home-menu-item primary" onClick={() => setNaming(true)}>
          <Plus size={16} />
          <span>New map</span>
        </button>
      )}
      <button className="home-menu-item" disabled title="Coming soon: run a map for your players">
        <Play size={16} />
        <span>Start session</span>
      </button>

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
