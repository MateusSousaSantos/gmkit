import { useEffect, useReducer, useState } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { Armchair, Bug, Flame, FolderOpen, Grid2x2, House, LandPlot, Lightbulb, Save, Settings } from "lucide-react";
import { MapCanvas } from "./canvas/MapCanvas";
import { TilesTab } from "./tabs/TilesTab";
import { PropsTab } from "./tabs/PropsTab";
import { LightsTab } from "./tabs/LightsTab";
import { AreasTab } from "./tabs/AreasTab";
import { ConfigTab } from "./tabs/ConfigTab";
import { LayersPanel } from "./layers/LayersPanel";
import { AreaDialog } from "./AreaDialog";
import { Toolbar } from "./editor/Toolbar";
import { brushShape, initialState, paintingTarget, reduce } from "./editor/state";
import { useEditorKeys } from "./editor/useEditorKeys";
import { api, connect } from "./map/api";
import { MapMirror } from "./map/mirror";
import type { LayerMirror } from "./map/mirror";
import type { AreaId, ObjectDraft, ObjectId } from "./map/types";
import "./App.css";

const TABS = [
  ["tiles", Grid2x2, "Tiles", "Terrains and walls"],
  ["props", Armchair, "Props", "Props (P)"],
  ["lights", Flame, "Lights", "Lights (L)"],
  ["areas", LandPlot, "Areas", "Areas (A)"],
  ["config", Settings, "Config", "Map settings"],
] as const;

function App() {
  const [mirror] = useState(() => new MapMirror());
  const [layers, setLayers] = useState<LayerMirror[]>([]);
  // Tool, draw target, tab and selections: one state machine (design/editor-state.md).
  const [state, dispatch] = useReducer(reduce, initialState);
  const { mode, target, tab, terrain, wallType, snap, placing, view } = state;
  const layerId = state.layer;
  const selectedObject = state.object;
  const selectedArea = state.area;
  // Stable for children that subscribe with it; a found object also selects its layer and opens Props
  // (a prop) or Lights (a bare light).
  const [onSelectObject] = useState(() => (id: ObjectId | null) => {
    const object = id === null ? undefined : mirror.object(id);
    dispatch({ type: "object", id, layer: id === null ? undefined : mirror.objectLayer(id)?.id, target: object?.sprite ? "props" : "lights" });
  });
  const [onStartPlace] = useState(() => (draft: ObjectDraft) => dispatch({ type: "placeStart", draft }));
  const [areaDialog, setAreaDialog] = useState<AreaId | null>(null);
  const [status, setStatus] = useState("");
  const [mapName, setMapName] = useState("");

  // Keep the layers list in sync with the mirror; select a layer when it appears.
  useEffect(() => {
    let known = new Set<number>();
    const off = mirror.subscribe({
      structure: () => {
        const added = mirror.layers.find((l) => !known.has(l.id));
        known = new Set(mirror.layers.map((l) => l.id));
        setLayers([...mirror.layers]);
        dispatch({ type: "layers", ids: mirror.layers.map((l) => l.id), added: added?.id });
        setMapName(mirror.settings.name);
      },
      props: () => setLayers([...mirror.layers]),
      // Props and lights are listed under their layer.
      object: () => setLayers([...mirror.layers]),
      settings: () => setMapName(mirror.settings.name),
      // An area removed (e.g. by undo) can't stay selected.
      area: () => dispatch({ type: "areasChanged", exists: (id) => !!mirror.area(id) }),
    });
    const ready = connect(mirror);
    return () => {
      off();
      ready.then((disconnect) => disconnect());
    };
  }, [mirror]);

  const run = (p: Promise<unknown>) => p.then(() => setStatus("")).catch((e) => setStatus(String(e)));
  useEditorKeys(state, dispatch, mirror, run);

  const active = layers.find((l) => l.id === layerId);

  const pickFolder = async (action: (dir: string) => Promise<void>) => {
    const dir = await open({ directory: true });
    if (dir) run(action(dir));
  };

  return (
    <div className="app">
      <header className="topbar">
        <span className="map-name">{mapName}</span>
        <button className="icon" onClick={() => pickFolder(api.save)} title="Save map">
          <Save size={16} />
          <span>Save</span>
        </button>
        <button className="icon" onClick={() => pickFolder(api.load)} title="Open map">
          <FolderOpen size={16} />
          <span>Open</span>
        </button>
        <span className="divider" />
        <button className={`icon ${view.lighting ? "on" : ""}`} onClick={() => dispatch({ type: "view", flag: "lighting" })} title="Preview lighting (Shift+L)">
          <Lightbulb size={16} />
          <span>Lighting</span>
        </button>
        <button className={`icon ${view.roofs ? "on" : ""}`} onClick={() => dispatch({ type: "view", flag: "roofs" })} title="Show roofs (Shift+R)">
          <House size={16} />
          <span>Roofs</span>
        </button>
        <button className={`icon ${view.edges ? "on" : ""}`} onClick={() => dispatch({ type: "view", flag: "edges" })} title="Show blocking edges (debug)">
          <Bug size={16} />
          <span>Edges</span>
        </button>
        <span className="status">{status}</span>
      </header>

      <Toolbar state={state} dispatch={dispatch} />

      <MapCanvas
        mirror={mirror}
        brush={{
          layer: layerId,
          terrain: mode === "paint" ? terrain : null,
          shape: brushShape(state),
          target,
          wall: mode === "paint" ? { ty: wallType } : null,
          snap,
          area: selectedArea,
          erase: mode === "erase",
        }}
        showAreas={view.areas}
        roofs={view.roofs}
        onSelectArea={(id) => {
          dispatch({ type: "area", id, from: "map" });
          if (id !== null) setStatus("");
        }}
        onStatus={setStatus}
        showEdges={view.edges}
        lighting={view.lighting}
        selectedObject={selectedObject}
        onSelectObject={onSelectObject}
        placing={placing}
        onPlaceEnd={(err) => {
          dispatch({ type: "placeEnd" });
          if (err) setStatus(String(err));
        }}
        onPick={(layer, t) => dispatch({ type: "terrain", id: t, layer })}
        onPickWall={(layer, w) => dispatch({ type: "wall", id: w.ty, layer })}
      />

      {target === "areas" && state.tool.kind !== "none" && (
        <div className="canvas-hint">
          {mode === "erase"
            ? "Erasing area cells"
            : selectedArea !== null
              ? `Painting ${mirror.area(selectedArea)?.name ?? "area"}: the bucket adds a closed room to it`
              : "Bucket inside a closed room to make an area, or select one to paint it"}
        </div>
      )}
      {(target === "props" || target === "lights") && (selectedObject !== null || placing) && (
        <div className="canvas-hint">{snap ? "Snap mode: press S to move freely" : "Press S to snap to the grid"}</div>
      )}

      <aside className="sidebar panels">
          <LayersPanel
            mirror={mirror}
            layers={layers}
            selected={layerId}
            onSelect={(id) => dispatch({ type: "layer", id })}
            selectedObject={selectedObject}
            onSelectObject={onSelectObject}
            run={run}
          />

        {/* The tabs scroll on their own, under the layers list's resizable box. */}
        <div className="sidebar-scroll">
        <nav className="tabs" role="tablist">
          {TABS.map(([t, Icon, label, title]) => (
            <button key={t} role="tab" aria-selected={tab === t} className={tab === t ? "on" : ""} onClick={() => dispatch({ type: "tab", tab: t })} title={title}>
              <Icon size={16} />
              <span>{label}</span>
            </button>
          ))}
        </nav>

        {/* Tabs stay mounted when hidden, so scroll and open sections survive switching. */}
        <div className="tab" hidden={tab !== "tiles"}>
          <TilesTab
            mirror={mirror}
            layer={active}
            terrain={terrain}
            wallType={wallType}
            painting={paintingTarget(state)}
            onPickTerrain={(id) => dispatch({ type: "terrain", id })}
            onPickWall={(id) => dispatch({ type: "wall", id })}
            run={run}
          />
        </div>

        <div className="tab" hidden={tab !== "props"}>
          <PropsTab mirror={mirror} onStartPlace={onStartPlace} selected={tab === "props" ? selectedObject : null} onSelect={onSelectObject} run={run} />
        </div>

        <div className="tab" hidden={tab !== "lights"}>
          <LightsTab mirror={mirror} onStartPlace={onStartPlace} selected={tab === "lights" ? selectedObject : null} onSelect={onSelectObject} run={run} />
        </div>

        <div className="tab" hidden={tab !== "areas"}>
          <AreasTab
            mirror={mirror}
            selected={selectedArea}
            onSelect={(id) => dispatch({ type: "area", id, from: "tab" })}
            onOpen={setAreaDialog}
            overlay={view.areas}
            onToggleOverlay={() => dispatch({ type: "view", flag: "areas" })}
            run={run}
            onStatus={setStatus}
          />
        </div>

        <div className="tab" hidden={tab !== "config"}>
          <ConfigTab mirror={mirror} run={run} />
        </div>
        </div>
      </aside>

      {areaDialog !== null && <AreaDialog key={areaDialog} mirror={mirror} id={areaDialog} run={run} onClose={() => setAreaDialog(null)} />}
    </div>
  );
}

export default App;
