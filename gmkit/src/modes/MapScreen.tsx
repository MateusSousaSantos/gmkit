import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import { createPortal } from "react-dom";
import { ArrowLeft, LayoutGrid, Save } from "lucide-react";
import type { Camera, MapPicture, MapView } from "../canvas/MapView";
import { api, connect } from "../map/api";
import { MapMirror } from "../map/mirror";
import { MODES } from "./modes";
import type { OpenMap } from "./openMap";
import { useMapKeys } from "./useMapKeys";
import "../App.css";

interface Props {
  /** Id of the mode it opens in; the first one if left out. */
  mode?: string;
  /** Where the map was opened from. */
  back: "Home" | "Session";
  /** Goes there, after saving. */
  onBack(): void;
}

/** An open map: the top bar, and the screen of the current mode under it (design/modes.md). */
export function MapScreen({ mode: first, back, onBack }: Props) {
  const [mirror] = useState(() => new MapMirror());
  const [mode, setMode] = useState(() => MODES.find((m) => m.id === first) ?? MODES[0]);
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
  const openMap = useMemo<OpenMap>(() => ({ mirror, view, camera, picture, states: new Map(), run, setStatus }), [mirror, run]);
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
        <button className="icon" onClick={() => run(save().then(onBack))} title={back === "Home" ? "Save and go back to your maps" : "Save and go back to the session"}>
          {back === "Home" ? <LayoutGrid size={16} /> : <ArrowLeft size={16} />}
          <span>{back}</span>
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
      <mode.Screen key={mode.id} openMap={openMap} topBar={topBar} />
    </div>
  );
}
