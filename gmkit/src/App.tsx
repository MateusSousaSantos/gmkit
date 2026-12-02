import { useEffect, useState } from "react";
import type { CSSProperties } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { Eraser, PaintBucket, Paintbrush, SquareDashed } from "lucide-react";
import { MapCanvas } from "./canvas/MapCanvas";
import { TerrainSwatch } from "./TerrainSwatch";
import { LayersPanel } from "./layers/LayersPanel";
import { api, connect } from "./map/api";
import { MapMirror } from "./map/mirror";
import type { LayerMirror } from "./map/mirror";
import type { LayerId, Terrain, TerrainId } from "./map/types";
import "./App.css";

type Mode = "paint" | "erase";
type Tool = Mode | "rect" | "fill";
const isShape = (t: Tool): t is "rect" | "fill" => t === "rect" || t === "fill";

/** Paint/Erase on a shape tool first switch its mode; once the mode matches, they switch to the plain tool. */
const pick = (m: Mode) => (s: { tool: Tool; mode: Mode }) =>
  isShape(s.tool) && s.mode !== m ? { ...s, mode: m } : { tool: m, mode: m };

function App() {
  const [mirror] = useState(() => new MapMirror());
  const [layers, setLayers] = useState<LayerMirror[]>([]);
  const [layerId, setLayerId] = useState<LayerId>(0);
  // `mode` is the last of Paint/Erase used; the rectangle and bucket tools paint or erase by it.
  const [{ tool, mode }, setTools] = useState<{ tool: Tool; mode: Mode }>({ tool: "paint", mode: "paint" });
  const [terrain, setTerrain] = useState<TerrainId>(0);
  const [showEdges, setShowEdges] = useState(false);
  const [panelsWidth, setPanelsWidth] = useState(300);
  const [status, setStatus] = useState("");

  // Keep the toolbar in sync with the mirror; select a layer when it appears.
  useEffect(() => {
    let known = new Set<LayerId>();
    const off = mirror.subscribe({
      structure: () => {
        const added = mirror.layers.find((l) => !known.has(l.id));
        known = new Set(mirror.layers.map((l) => l.id));
        setLayers([...mirror.layers]);
        setLayerId((cur) => (added ? added.id : known.has(cur) ? cur : (mirror.layers[0]?.id ?? 0)));
      },
      props: () => setLayers([...mirror.layers]),
    });
    const ready = connect(mirror);
    return () => {
      off();
      ready.then((disconnect) => disconnect());
    };
  }, [mirror]);

  const run = (p: Promise<unknown>) => p.then(() => setStatus("")).catch((e) => setStatus(String(e)));

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement) return;
      const key = e.key.toLowerCase();
      if (e.ctrlKey && key === "z") run(e.shiftKey ? api.redo() : api.undo());
      else if (e.ctrlKey && key === "y") run(api.redo());
      else if (!e.ctrlKey && key === "b") setTools(pick("paint"));
      else if (!e.ctrlKey && key === "e") setTools(pick("erase"));
      else if (!e.ctrlKey && key === "r") setTools((s) => ({ ...s, tool: "rect" }));
      else if (!e.ctrlKey && key === "g") setTools((s) => ({ ...s, tool: "fill" }));
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const active = layers.find((l) => l.id === layerId);

  /** Asks for a 128×128 PNG, adds it to the shared library and assigns it to the terrain. */
  const importAtlas = async (t: Terrain) => {
    const path = await open({ filters: [{ name: "Terrain atlas (4×4 tiles of 32px)", extensions: ["png"] }] });
    if (!path || !active) return;
    run(api.importAtlas(path).then((atlas) => api.apply({ type: "EditTerrain", layer: active.id, old: t, new: { ...t, atlas } })));
  };

  const pickFolder = async (action: (dir: string) => Promise<void>) => {
    const dir = await open({ directory: true });
    if (dir) run(action(dir));
  };

  return (
    <div className="app" style={{ "--panels-width": `${panelsWidth}px` } as CSSProperties}>
      <header className="topbar">
        <button onClick={() => pickFolder(api.save)}>Save</button>
        <button onClick={() => pickFolder(api.load)}>Open</button>
        <button className={showEdges ? "on" : ""} onClick={() => setShowEdges(!showEdges)} title="Show blocking edges (debug)">
          Edges
        </button>
        <span className="status">{status}</span>
      </header>

      <aside className={`sidebar tools ${mode}`}>
        <button className={tool === "paint" ? "on" : ""} onClick={() => setTools(pick("paint"))} title="Paint (B)">
          <Paintbrush size={24} />
        </button>
        <button className={tool === "erase" ? "on" : ""} onClick={() => setTools(pick("erase"))} title="Erase (E)">
          <Eraser size={24} />
        </button>
        {(
          [
            ["rect", SquareDashed, "Rectangle (R)"],
            ["fill", PaintBucket, "Bucket fill (G)"],
          ] as const
        ).map(([t, Icon, title]) => (
          <button
            key={t}
            className={tool === t ? "on" : ""}
            onClick={() => setTools((s) => ({ ...s, tool: t }))}
            title={`${title}: ${mode === "paint" ? "paints" : "erases"}; Paint/Erase switch it`}
          >
            <Icon size={24} />
            <span className={`badge ${mode}`}>{mode === "paint" ? <Paintbrush size={11} /> : <Eraser size={11} />}</span>
          </button>
        ))}
      </aside>

      <MapCanvas
        mirror={mirror}
        brush={{
          layer: layerId,
          terrain: mode === "paint" ? terrain : null,
          shape: isShape(tool) ? tool : "free",
        }}
        showEdges={showEdges}
      />

      <div
        className="resize"
        title="Drag to resize"
        onPointerDown={(e) => e.currentTarget.setPointerCapture(e.pointerId)}
        onPointerMove={(e) => {
          if (e.currentTarget.hasPointerCapture(e.pointerId))
            setPanelsWidth(Math.min(600, Math.max(220, window.innerWidth - e.clientX)));
        }}
      />

      <aside className="sidebar panels">
        <LayersPanel mirror={mirror} layers={layers} selected={layerId} onSelect={setLayerId} run={run} />

        <section className="tileset">
          <h2>Tileset</h2>
          {Object.entries(Object.groupBy(active?.terrains ?? [], (t) => t.tag || "other")).map(([tag, terrains]) => (
            <div key={tag}>
              <span className="tag">{tag}</span>
              <div className="swatches">
                {terrains!.map((t) => (
                  <TerrainSwatch
                    key={t.id}
                    terrain={t}
                    selected={terrain === t.id && mode === "paint"}
                    onSelect={() => {
                      setTerrain(t.id);
                      setTools((s) => (isShape(s.tool) ? { ...s, mode: "paint" } : { tool: "paint", mode: "paint" }));
                    }}
                    onImport={() => importAtlas(t)}
                  />
                ))}
              </div>
            </div>
          ))}
        </section>
      </aside>
    </div>
  );
}

export default App;
