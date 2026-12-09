import { useEffect, useRef, useState } from "react";
import type { CSSProperties } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { Eraser, House, Lightbulb, PaintBucket, Paintbrush, Pipette, Settings, SquareDashed } from "lucide-react";
import { MapCanvas } from "./canvas/MapCanvas";
import { TerrainSwatch } from "./TerrainSwatch";
import { WallSwatch } from "./WallSwatch";
import { VariantWeights } from "./VariantWeights";
import { MapSettingsDialog } from "./MapSettingsDialog";
import { DEFAULT_LIGHT, LightsPanel } from "./LightsPanel";
import { LayersPanel } from "./layers/LayersPanel";
import { AreasPanel } from "./AreasPanel";
import { AreaDialog } from "./AreaDialog";
import { api, connect } from "./map/api";
import { MapMirror } from "./map/mirror";
import type { LayerMirror } from "./map/mirror";
import type { AreaId, LayerId, LightId, Terrain, TerrainId, WallTypeId } from "./map/types";
import "./App.css";

type Mode = "paint" | "erase";
type DrawTool = Mode | "rect" | "fill";
type Tool = DrawTool | "pick";
const isShape = (t: Tool): t is "rect" | "fill" => t === "rect" || t === "fill";
/** `prev` is the tool the picker returns to after a pick. */
type Tools = { tool: Tool; mode: Mode; prev: DrawTool };

/** Paint/Erase on a shape tool first switch its mode; once the mode matches, they switch to the plain tool. */
const pick = (m: Mode) => (s: Tools): Tools =>
  isShape(s.tool) && s.mode !== m ? { ...s, mode: m } : { tool: m, mode: m, prev: m };
const selectTool = (t: DrawTool) => (s: Tools): Tools => ({ ...s, tool: t, prev: t });
/** Toggles the picker, remembering the tool to go back to. */
const togglePicker = (s: Tools): Tools => (s.tool === "pick" ? { ...s, tool: s.prev } : { ...s, tool: "pick" });
/** After choosing a terrain, paint with it: shape tools keep their shape, others become Paint. */
const paintWith = (s: Tools): Tools => {
  const t = s.tool === "pick" ? s.prev : s.tool;
  return isShape(t) ? { tool: t, mode: "paint", prev: t } : { tool: "paint", mode: "paint", prev: "paint" };
};

function App() {
  const [mirror] = useState(() => new MapMirror());
  const [layers, setLayers] = useState<LayerMirror[]>([]);
  const [layerId, setLayerId] = useState<LayerId>(0);
  // `mode` is the last of Paint/Erase used; the rectangle and bucket tools paint or erase by it.
  const [{ tool, mode }, setTools] = useState<Tools>({ tool: "paint", mode: "paint", prev: "paint" });
  // Holding Alt picks without leaving the current tool.
  const [altHeld, setAltHeld] = useState(false);
  const picking = altHeld || tool === "pick";
  const [terrain, setTerrain] = useState<TerrainId>(0);
  // What the draw tools act on: cells, edge walls (design/walls.md), lights (design/lighting.md),
  // or area cells (design/areas.md).
  const [target, setTarget] = useState<"tiles" | "walls" | "lights" | "areas">("tiles");
  const [wallType, setWallType] = useState<WallTypeId>(0);
  const drawWalls = () => {
    setTarget("walls");
    setTools(paintWith);
  };
  // The light card is being dragged from the panel.
  const [placing, setPlacing] = useState(false);
  // Lights move freely unless snap mode is on (S).
  const [snap, setSnap] = useState(false);
  const [selectedLight, setSelectedLight] = useState<LightId | null>(null);
  const selectedRef = useRef(selectedLight);
  selectedRef.current = selectedLight;
  const targetRef = useRef(target);
  targetRef.current = target;
  const [selectedArea, setSelectedArea] = useState<AreaId | null>(null);
  const selectedAreaRef = useRef(selectedArea);
  selectedAreaRef.current = selectedArea;
  const [areaDialog, setAreaDialog] = useState<AreaId | null>(null);
  // Area overlay (eye in the Areas panel); entering Areas mode shows it.
  const [showAreas, setShowAreas] = useState(false);
  // Roofs: off by default so the editor shows insides.
  const [roofs, setRoofs] = useState(false);
  const editAreas = () => {
    setTarget("areas");
    setShowAreas(true);
    setTools(paintWith);
  };
  /** Selects an area (or none) and the Areas tools. */
  const selectArea = (id: AreaId | null) => {
    setSelectedArea(id);
    editAreas();
  };
  // Lighting preview: off by default in the editor so dark maps stay editable.
  const [lighting, setLighting] = useState(false);
  const editLights = () => {
    setTarget("lights");
    setTools(paintWith);
  };
  /** Selects a light (from the map or the layers panel), its layer, and the lights tools. */
  const selectLight = (id: LightId | null) => {
    setSelectedLight(id);
    const layer = id === null ? undefined : mirror.lightLayer(id);
    if (!layer) return;
    setLayerId(layer.id);
    editLights();
  };
  const selectLightRef = useRef(selectLight);
  selectLightRef.current = selectLight;
  // Stable for children that subscribe with it.
  const [onSelectLight] = useState(() => (id: LightId | null) => selectLightRef.current(id));
  const [showEdges, setShowEdges] = useState(false);
  const [panelsWidth, setPanelsWidth] = useState(300);
  const [status, setStatus] = useState("");
  const [mapName, setMapName] = useState("");
  const [showSettings, setShowSettings] = useState(false);

  // Keep the toolbar in sync with the mirror; select a layer when it appears.
  useEffect(() => {
    let known = new Set<LayerId>();
    const off = mirror.subscribe({
      structure: () => {
        const added = mirror.layers.find((l) => !known.has(l.id));
        known = new Set(mirror.layers.map((l) => l.id));
        setLayers([...mirror.layers]);
        setLayerId((cur) => (added ? added.id : known.has(cur) ? cur : (mirror.layers[0]?.id ?? 0)));
        setMapName(mirror.settings.name);
      },
      props: () => setLayers([...mirror.layers]),
      // Lights are listed under their layer.
      light: () => setLayers([...mirror.layers]),
      settings: () => setMapName(mirror.settings.name),
      // An area removed (e.g. by undo) can't stay selected.
      area: () => setSelectedArea((cur) => (cur !== null && !mirror.area(cur) ? null : cur)),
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
      else if (!e.ctrlKey && !e.shiftKey && key === "r") setTools(selectTool("rect"));
      else if (!e.ctrlKey && key === "g") setTools(selectTool("fill"));
      else if (!e.ctrlKey && key === "i") setTools(togglePicker);
      else if (!e.ctrlKey && key === "w") drawWalls();
      else if (!e.ctrlKey && e.shiftKey && key === "l") setLighting((on) => !on);
      else if (!e.ctrlKey && key === "l") editLights();
      else if (!e.ctrlKey && key === "s" && targetRef.current === "lights") setSnap((on) => !on);
      else if (!e.ctrlKey && e.shiftKey && key === "r") setRoofs((on) => !on);
      else if (!e.ctrlKey && key === "a") editAreas();
      else if (key === "escape") {
        setSelectedLight(null);
        if (targetRef.current === "areas") setSelectedArea(null);
      } else if ((key === "delete" || key === "backspace") && targetRef.current === "areas" && selectedAreaRef.current !== null) {
        const area = mirror.area(selectedAreaRef.current);
        if (area) run(api.apply({ type: "EditArea", old: area, new: null }));
        setSelectedArea(null);
      } else if ((key === "delete" || key === "backspace") && selectedRef.current !== null) {
        const id = selectedRef.current;
        const light = mirror.light(id);
        const layer = mirror.lightLayer(id);
        if (light && layer) run(api.apply({ type: "EditLight", layer: layer.id, old: light, new: null }));
        setSelectedLight(null);
      } else return;
      e.preventDefault();
    };
    const onAlt = (e: KeyboardEvent) => {
      if (e.key !== "Alt") return;
      e.preventDefault();
      setAltHeld(e.type === "keydown");
    };
    const onBlur = () => setAltHeld(false);
    window.addEventListener("keydown", onKey);
    window.addEventListener("keydown", onAlt);
    window.addEventListener("keyup", onAlt);
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("keydown", onAlt);
      window.removeEventListener("keyup", onAlt);
      window.removeEventListener("blur", onBlur);
    };
  }, []);

  const active = layers.find((l) => l.id === layerId);
  const selectedTerrain = active?.terrains.find((t) => t.id === terrain);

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
        <span className="map-name">{mapName}</span>
        <button className="icon" onClick={() => setShowSettings(true)} title="Map settings">
          <Settings size={16} />
        </button>
        <button onClick={() => pickFolder(api.save)}>Save</button>
        <button onClick={() => pickFolder(api.load)}>Open</button>
        <button className={`icon ${lighting ? "on" : ""}`} onClick={() => setLighting(!lighting)} title="Preview lighting (Shift+L)">
          <Lightbulb size={16} />
        </button>
        <button className={`icon ${roofs ? "on" : ""}`} onClick={() => setRoofs(!roofs)} title="Show roofs (Shift+R)">
          <House size={16} />
        </button>
        <button className={showEdges ? "on" : ""} onClick={() => setShowEdges(!showEdges)} title="Show blocking edges (debug)">
          Edges
        </button>
        <span className="status">{status}</span>
      </header>

      <aside className={`sidebar tools ${mode}`}>
        <button className={tool === "paint" && !picking ? "on" : ""} onClick={() => setTools(pick("paint"))} title="Paint (B)">
          <Paintbrush size={24} />
        </button>
        <button className={tool === "erase" && !picking ? "on" : ""} onClick={() => setTools(pick("erase"))} title="Erase (E)">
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
            className={tool === t && !picking ? "on" : ""}
            disabled={t === "fill" && target === "walls" && mode === "paint"}
            onClick={() => setTools(selectTool(t))}
            title={`${title}: ${mode === "paint" ? "paints" : "erases"}; Paint/Erase switch it`}
          >
            <Icon size={24} />
            <span className={`badge ${mode}`}>{mode === "paint" ? <Paintbrush size={11} /> : <Eraser size={11} />}</span>
          </button>
        ))}
        <button className={`picker ${picking ? "on" : ""}`} onClick={() => setTools(togglePicker)} title="Pick terrain (I, or hold Alt)">
          <Pipette size={24} />
        </button>
      </aside>

      <MapCanvas
        mirror={mirror}
        brush={{
          layer: layerId,
          terrain: mode === "paint" ? terrain : null,
          shape: picking ? "pick" : isShape(tool) ? tool : "free",
          target,
          wall: mode === "paint" ? { ty: wallType } : null,
          snap,
          area: selectedArea,
          erase: mode === "erase",
        }}
        showAreas={showAreas}
        roofs={roofs}
        onSelectArea={(id) => {
          setSelectedArea(id);
          setTools(paintWith);
          if (id !== null) setStatus("");
        }}
        onStatus={setStatus}
        showEdges={showEdges}
        lighting={lighting}
        selectedLight={selectedLight}
        onSelectLight={onSelectLight}
        placing={placing ? DEFAULT_LIGHT : null}
        onPlaceEnd={(err) => {
          setPlacing(false);
          if (err) setStatus(String(err));
        }}
        onPick={(layer, t) => {
          setLayerId(layer);
          setTerrain(t);
          setTarget("tiles");
          setTools(paintWith);
        }}
        onPickWall={(layer, w) => {
          setLayerId(layer);
          setWallType(w.ty);
          drawWalls();
        }}
      />

      {target === "areas" && (
        <div className="canvas-hint">
          {mode === "erase"
            ? "Erasing area cells"
            : selectedArea !== null
              ? `Painting ${mirror.area(selectedArea)?.name ?? "area"}: the bucket adds a closed room to it`
              : "Bucket inside a closed room to make an area, or select one to paint it"}
        </div>
      )}
      {target === "lights" && (selectedLight !== null || placing) && (
        <div className="canvas-hint">{snap ? "Snap mode: press S to move lights freely" : "Press S to go to snap mode"}</div>
      )}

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
        <LayersPanel
          mirror={mirror}
          layers={layers}
          selected={layerId}
          onSelect={setLayerId}
          selectedLight={selectedLight}
          onSelectLight={onSelectLight}
          run={run}
        />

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
                    selected={terrain === t.id && mode === "paint" && target === "tiles"}
                    onSelect={() => {
                      setTerrain(t.id);
                      setTarget("tiles");
                      setTools(paintWith);
                    }}
                    onImport={() => importAtlas(t)}
                  />
                ))}
              </div>
            </div>
          ))}
          {active && selectedTerrain && (
            <VariantWeights key={selectedTerrain.atlas} mirror={mirror} layer={active.id} terrain={selectedTerrain} run={run} />
          )}
        </section>

        <section className="walls">
          <h2>Walls</h2>
          {Object.entries(Object.groupBy(active?.wall_types ?? [], (w) => w.tag || "other")).map(([tag, walls]) => (
            <div key={tag}>
              <span className="tag">{tag}</span>
              <div className="swatches">
                {walls!.map((w) => (
                  <WallSwatch
                    key={w.id}
                    wall={w}
                    selected={target === "walls" && wallType === w.id && mode === "paint"}
                    onSelect={() => {
                      setWallType(w.id);
                      drawWalls();
                    }}
                  />
                ))}
              </div>
            </div>
          ))}
        </section>

        <LightsPanel
          mirror={mirror}
          onStartPlace={() => {
            setSelectedLight(null);
            editLights();
            setPlacing(true);
          }}
          selected={selectedLight}
          onSelect={onSelectLight}
          run={run}
        />

        <AreasPanel
          mirror={mirror}
          selected={selectedArea}
          onSelect={selectArea}
          onOpen={setAreaDialog}
          overlay={showAreas}
          onToggleOverlay={() => setShowAreas(!showAreas)}
          run={run}
          onStatus={setStatus}
        />
      </aside>

      {areaDialog !== null && <AreaDialog key={areaDialog} mirror={mirror} id={areaDialog} run={run} onClose={() => setAreaDialog(null)} />}
      {showSettings && <MapSettingsDialog mirror={mirror} run={run} onClose={() => setShowSettings(false)} />}
    </div>
  );
}

export default App;
