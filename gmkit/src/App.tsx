import { useEffect, useState } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { MapCanvas } from "./canvas/MapCanvas";
import { PLACEHOLDER_TILES } from "./canvas/MapView";
import { api, connect } from "./map/api";
import { MapMirror, layerMeta } from "./map/mirror";
import type { LayerMirror } from "./map/mirror";
import type { Command, LayerId } from "./map/types";
import "./App.css";

type Tool = "paint" | "erase";

function App() {
  const [mirror] = useState(() => new MapMirror());
  const [layers, setLayers] = useState<LayerMirror[]>([]);
  const [layerId, setLayerId] = useState<LayerId>(0);
  const [tool, setTool] = useState<Tool>("paint");
  const [tile, setTile] = useState(0);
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
    });
    const ready = connect(mirror);
    return () => {
      off();
      ready.then((disconnect) => disconnect());
    };
  }, [mirror]);

  const run = (p: Promise<unknown>) => p.then(() => setStatus("")).catch((e) => setStatus(String(e)));
  const apply = (cmd: Command) => run(api.apply(cmd));

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) return;
      const key = e.key.toLowerCase();
      if (e.ctrlKey && key === "z") run(e.shiftKey ? api.redo() : api.undo());
      else if (e.ctrlKey && key === "y") run(api.redo());
      else if (!e.ctrlKey && key === "b") setTool("paint");
      else if (!e.ctrlKey && key === "e") setTool("erase");
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const index = layers.findIndex((l) => l.id === layerId);
  const active = layers[index];

  const pickFolder = async (action: (dir: string) => Promise<void>) => {
    const dir = await open({ directory: true });
    if (dir) run(action(dir));
  };

  return (
    <div className="app">
      <header className="toolbar">
        <div className="group">
          <button className={tool === "paint" ? "on" : ""} onClick={() => setTool("paint")} title="Paint (B)">
            Paint
          </button>
          <button className={tool === "erase" ? "on" : ""} onClick={() => setTool("erase")} title="Erase (E)">
            Erase
          </button>
        </div>

        <div className="group">
          {PLACEHOLDER_TILES.map((t, id) => (
            <button
              key={id}
              className={`swatch ${tile === id && tool === "paint" ? "on" : ""}`}
              style={{ background: `#${t.color.toString(16).padStart(6, "0")}` }}
              title={t.name}
              onClick={() => {
                setTile(id);
                setTool("paint");
              }}
            />
          ))}
        </div>

        <div className="group">
          <select value={layerId} onChange={(e) => setLayerId(Number(e.target.value))}>
            {[...layers].reverse().map((l) => (
              <option key={l.id} value={l.id}>
                {l.name}
              </option>
            ))}
          </select>
          <label title="Visible (view only, not undoable)">
            <input
              type="checkbox"
              checked={active?.visible ?? true}
              onChange={(e) => active && mirror.setVisible(active.id, e.target.checked)}
            />
            Show
          </label>
          <button
            title="Add layer above"
            onClick={() =>
              apply({
                type: "AddLayer",
                index: index + 1,
                layer: { id: 0, name: `Layer ${layers.length + 1}`, visible: true, opacity: 1, gm_only: false, tiles: [] },
              })
            }
          >
            +
          </button>
          <button
            title="Remove layer"
            disabled={!active || layers.length < 2}
            onClick={() => apply({ type: "RemoveLayer", index, layer: layerMeta(active) })}
          >
            −
          </button>
          <button
            title="Move layer up"
            disabled={index >= layers.length - 1}
            onClick={() => apply({ type: "ReorderLayer", from: index, to: index + 1 })}
          >
            ▲
          </button>
          <button
            title="Move layer down"
            disabled={index <= 0}
            onClick={() => apply({ type: "ReorderLayer", from: index, to: index - 1 })}
          >
            ▼
          </button>
        </div>

        <div className="group">
          <button onClick={() => pickFolder(api.save)}>Save</button>
          <button onClick={() => pickFolder(api.load)}>Open</button>
        </div>

        <span className="status">{status}</span>
      </header>

      <MapCanvas mirror={mirror} brush={{ layer: layerId, tile: tool === "paint" ? tile : null }} />
    </div>
  );
}

export default App;
