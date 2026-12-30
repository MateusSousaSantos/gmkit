import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import { createPortal } from "react-dom";
import { LayoutGrid, Save } from "lucide-react";
import type { Camera, MapPicture, MapView } from "../canvas/MapView";
import { api, connect } from "../map/api";
import { MapMirror } from "../map/mirror";
import { MODES } from "./modes";
import type { MapSession } from "./session";
import { useMapKeys } from "./useMapKeys";
import "../App.css";

interface Props {
  /** Back to the home gallery (after saving). */
  onHome(): void;
}

/** An open map: the top bar, and the screen of the current mode under it (design/modes.md). */
export function MapScreen({ onHome }: Props) {
  const [mirror] = useState(() => new MapMirror());
  const [mode, setMode] = useState(MODES[0]);
  const [status, setStatus] = useState("");
  const [mapName, setMapName] = useState("");
  const [items, setItems] = useState<HTMLElement | null>(null);
  const view = useRef<MapView>(null);
  const camera = useRef<Camera>(null);
  const picture = useRef<Promise<MapPicture | null>>(null);

  useEffect(() => {
    const name = () => setMapName(mirror.settings.name);
    const off = mirror.subscribe({ structure: name, settings: name });
    const ready = connect(mirror);
    return () => {
      off();
      ready.then((disconnect) => disconnect());
    };
  }, [mirror]);

  const run = useCallback((p: Promise<unknown>) => void p.then(() => setStatus("")).catch((e) => setStatus(String(e))), []);
  const session = useMemo<MapSession>(() => ({ mirror, view, camera, picture, states: new Map(), run, setStatus }), [mirror, run]);
  const topBar = useCallback((node: ReactNode) => items && createPortal(node, items), [items]);

  // Saves map.ron, then the gallery picture (design/home.md).
  const save = async () => {
    // A field still being typed in commits when it loses focus.
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    await api.settled();
    // The board has no map canvas: the last one left its picture.
    const thumb = await (view.current?.thumbnail() ?? picture.current);
    await api.save();
    // None was taken if the map closed before its art came: the saved one stays.
    if (view.current || picture.current) await api.saveThumbnail(thumb?.png ?? null);
  };
  useMapKeys(() => run(save()), run);

  return (
    <div className="app">
      <header className="topbar">
        <button className="icon" onClick={() => run(save().then(onHome))} title="Save and go back to your maps">
          <LayoutGrid size={16} />
          <span>Home</span>
        </button>
        <span className="map-name">{mapName}</span>
        <button className="icon" onClick={() => run(save())} title="Save map (Ctrl+S)">
          <Save size={16} />
          <span>Save</span>
        </button>
        <span className="divider" />
        <nav className="modes" aria-label="Mode">
          {MODES.map((m) => (
            <button
              key={m.id}
              className={`icon ${m === mode ? "on" : ""}`}
              aria-pressed={m === mode}
              title={m.title}
              onClick={() => {
                setStatus("");
                setMode(m);
              }}
            >
              <m.icon size={16} />
              <span>{m.label}</span>
            </button>
          ))}
        </nav>
        <span className="mode-items" ref={setItems} />
        <span className="status">{status}</span>
      </header>
      <mode.Screen key={mode.id} session={session} topBar={topBar} />
    </div>
  );
}
