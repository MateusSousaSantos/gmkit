import { useEffect, useReducer, useRef, useState } from "react";
import {
  Armchair,
  Bug,
  CloudFog,
  Flame,
  Grid2x2,
  Grid3x3,
  House,
  LandPlot,
  LayoutGrid,
  Lightbulb,
  Save,
  Settings,
  Sparkles,
  Trees,
} from "lucide-react";
import { MapCanvas } from "./canvas/MapCanvas";
import type { MapView } from "./canvas/MapView";
import { TilesTab } from "./tabs/TilesTab";
import { PropsTab } from "./tabs/PropsTab";
import { LightsTab } from "./tabs/LightsTab";
import { EffectsTab } from "./tabs/EffectsTab";
import { AreasTab } from "./tabs/AreasTab";
import { PlayAreaSection } from "./tabs/PlayAreaSection";
import { ConfigTab } from "./tabs/ConfigTab";
import { LayersPanel } from "./layers/LayersPanel";
import { AreaPanel } from "./AreaPanel";
import { ObjectWindow } from "./ObjectWindow";
import { Toolbar } from "./editor/Toolbar";
import {
  brushShape,
  initialState,
  isObjectTarget,
  objectTarget,
  optionsInTab,
  paintingTarget,
  reduce,
} from "./editor/state";
import { useEditorKeys } from "./editor/useEditorKeys";
import { api, connect } from "./map/api";
import { MapMirror } from "./map/mirror";
import type { LayerMirror } from "./map/mirror";
import type { ObjectDraft, ObjectId } from "./map/types";
import "./App.css";

const TABS = [
  ["tiles", Grid2x2, "Tiles", "Terrains, plants, walls, doors and windows"],
  ["props", Armchair, "Props", "Props (P)"],
  ["lights", Flame, "Lights", "Lights (L)"],
  ["effects", Sparkles, "Effects", "Particle effects (F)"],
  ["areas", LandPlot, "Areas", "Areas (A)"],
  ["config", Settings, "Map", "Map settings"],
] as const;

interface Props {
  /** Back to the home gallery (after saving). */
  onHome(): void;
}

/** The map editor screen. */
function App({ onHome }: Props) {
  const [mirror] = useState(() => new MapMirror());
  const [layers, setLayers] = useState<LayerMirror[]>([]);
  // Tool, draw target, tab and selections: one state machine (design/editor-state.md).
  const [state, dispatch] = useReducer(reduce, initialState);
  const {
    mode,
    target,
    tab,
    terrain,
    wallType,
    openingType,
    plants,
    snap,
    placing,
    view,
  } = state;
  const layerId = state.layer;
  const selectedObject = state.object;
  const selectedArea = state.area;
  // Stable for children that subscribe with it; a found object also selects its layer and opens Props
  // (a prop), Lights (a bare light) or Effects (a bare effect).
  const [onSelectObject] = useState(() => (id: ObjectId | null) => {
    const object = id === null ? undefined : mirror.object(id);
    dispatch({
      type: "object",
      id,
      layer: id === null ? undefined : mirror.objectLayer(id)?.id,
      target: object ? objectTarget(object) : undefined,
    });
  });
  const [onStartPlace] = useState(
    () => (draft: ObjectDraft) => dispatch({ type: "placeStart", draft }),
  );
  // The selected area's panel at the map's left edge; it follows the selection (design/areas.md, Editor).
  const [areaPanel, setAreaPanel] = useState(false);
  const [status, setStatus] = useState("");
  const [mapName, setMapName] = useState("");

  // Keep the layers list in sync with the mirror; select a layer when it appears.
  useEffect(() => {
    let known = new Set<number>();
    // An object removed (e.g. by undo) can't stay selected.
    const checkObjects = () =>
      dispatch({
        type: "objectsChanged",
        exists: (id) => !!mirror.object(id),
      });
    const off = mirror.subscribe({
      structure: () => {
        const added = mirror.layers.find((l) => !known.has(l.id));
        known = new Set(mirror.layers.map((l) => l.id));
        setLayers([...mirror.layers]);
        dispatch({
          type: "layers",
          ids: mirror.layers.map((l) => l.id),
          added: added?.id,
        });
        setMapName(mirror.settings.name);
        checkObjects();
      },
      props: () => setLayers([...mirror.layers]),
      // Props and lights are listed under their layer.
      object: () => {
        setLayers([...mirror.layers]);
        checkObjects();
      },
      settings: () => setMapName(mirror.settings.name),
      // An area removed (e.g. by undo) can't stay selected.
      area: () =>
        dispatch({ type: "areasChanged", exists: (id) => !!mirror.area(id) }),
    });
    const ready = connect(mirror);
    return () => {
      off();
      ready.then((disconnect) => disconnect());
    };
  }, [mirror]);

  const run = (p: Promise<unknown>) =>
    p.then(() => setStatus("")).catch((e) => setStatus(String(e)));
  useEditorKeys(state, dispatch, mirror, run);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey && e.key.toLowerCase() === "s") {
        e.preventDefault();
        run(save());
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  // The selected object, and whether its options open in a window or sit in the Lights or Effects tab.
  const object =
    selectedObject === null ? undefined : mirror.object(selectedObject);
  const inTab = !!object && optionsInTab(state, object);

  const active = layers.find((l) => l.id === layerId);

  const viewRef = useRef<MapView>(null);
  // Saves map.ron, then the gallery picture (design/home.md).
  const save = async () => {
    const thumb = (await viewRef.current?.thumbnail()) ?? null;
    await api.save();
    await api.saveThumbnail(thumb);
  };

  return (
    <div className="app">
      <header className="topbar">
        <button
          className="icon"
          onClick={() => run(save().then(onHome))}
          title="Save and go back to your maps"
        >
          <LayoutGrid size={16} />
          <span>Home</span>
        </button>
        <span className="map-name">{mapName}</span>
        <button
          className="icon"
          onClick={() => run(save())}
          title="Save map (Ctrl+S)"
        >
          <Save size={16} />
          <span>Save</span>
        </button>
        <span className="divider" />

        <button
          className={`icon ${view.edges ? "on" : ""}`}
          onClick={() => dispatch({ type: "view", flag: "edges" })}
          title="Show blocking edges (debug)"
        >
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
          opening: openingType,
          plants,
          snap,
          area: selectedArea,
          erase: mode === "erase",
        }}
        showAreas={view.areas}
        roofs={view.roofs}
        showBarrier={view.barrier}
        onPickArea={(id) => {
          dispatch({ type: "area", id, from: "map" });
          setStatus("");
        }}
        onDetectArea={(id) => {
          dispatch({ type: "areaDetected", id });
          setStatus("");
        }}
        onStatus={setStatus}
        viewRef={viewRef}
        showEdges={view.edges}
        showGrid={view.grid}
        lighting={view.lighting}
        effects={view.effects}
        crowns={view.crowns}
        selectedObject={selectedObject}
        onSelectObject={onSelectObject}
        optionsFor={
          object &&
          !inTab &&
          (isObjectTarget(target) || state.tool.kind === "none")
            ? object.id
            : null
        }
        optionsOpen={state.options}
        onToggleOptions={() => dispatch({ type: "options" })}
        placing={placing}
        onPlaceEnd={(err) => {
          dispatch({ type: "placeEnd" });
          if (err) setStatus(String(err));
        }}
        onPick={(layer, t) => dispatch({ type: "terrain", id: t, layer })}
        onPickWall={(layer, w) => dispatch({ type: "wall", id: w.ty, layer })}
        onPickOpening={(layer, id) => dispatch({ type: "opening", id, layer })}
        onPickPlant={(layer, plant) =>
          dispatch({ type: "plant", plant, layer })
        }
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
      {target === "openings" && state.tool.kind !== "none" && (
        <div className="canvas-hint">
          {mode === "erase"
            ? "Click a door or window to take it out; the wall closes"
            : active?.opening_types.find((o) => o.id === openingType)
                  ?.motion === "fixed"
              ? "Click a wall to put a window in it, or drag along the wall for several"
              : "Click a wall to put a door in it. Click a door to open or shut it, drag it to set how far, X moves its hinges"}
        </div>
      )}
      {target === "barrier" && state.tool.kind !== "none" && (
        <div className="canvas-hint">
          {mode === "erase"
            ? "Erasing playable cells: they go back under the fog"
            : "Paint where the game happens; everything else is under fog"}
        </div>
      )}
      {isObjectTarget(target) && (selectedObject !== null || placing) && (
        <div className="canvas-hint">
          {snap
            ? "Snap mode: press S to move freely"
            : "Press S to snap to the grid"}
        </div>
      )}

      <aside className="sidebar panels">
        <div className="map-options">
          <button
            className={`icon ${view.grid ? "on" : ""}`}
            onClick={() => dispatch({ type: "view", flag: "grid" })}
            title="Show grid (Shift+G)"
          >
            <Grid3x3 size={26} />
          </button>
          <button
            className={`icon ${view.lighting ? "on" : ""}`}
            onClick={() => dispatch({ type: "view", flag: "lighting" })}
            title="Preview lighting (Shift+L)"
          >
            <Lightbulb size={26} />
          </button>
          <button
            className={`icon ${view.roofs ? "on" : ""}`}
            onClick={() => dispatch({ type: "view", flag: "roofs" })}
            title="Show roofs (Shift+R)"
          >
            <House size={26} />
          </button>
          <button
            className={`icon ${view.effects ? "on" : ""}`}
            onClick={() => dispatch({ type: "view", flag: "effects" })}
            title="Animate particles and weather (Shift+F)"
          >
            <Sparkles size={26} />
          </button>
          <button
            className={`icon ${view.crowns ? "on" : ""}`}
            onClick={() => dispatch({ type: "view", flag: "crowns" })}
            title="Show tree crowns (Shift+T)"
          >
            <Trees size={26} />
          </button>
          <button
            className={`icon ${view.barrier ? "on" : ""}`}
            onClick={() => dispatch({ type: "view", flag: "barrier" })}
            title="Show the fog around the playable area (Shift+M)"
          >
            <CloudFog size={26} />
          </button>
        </div>
        <LayersPanel
          mirror={mirror}
          layers={layers}
          selected={layerId}
          onSelect={(id) => dispatch({ type: "layer", id })}
          selectedObject={selectedObject}
          onSelectObject={onSelectObject}
          run={run}
        />
        <nav className="tabs" role="tablist">
          {TABS.map(([t, Icon, label, title]) => (
            <button
              key={t}
              role="tab"
              aria-selected={tab === t}
              className={tab === t ? "on" : ""}
              onClick={() => dispatch({ type: "tab", tab: t })}
              title={title}
            >
              <Icon size={16} />
              <span>{label}</span>
            </button>
          ))}
        </nav>
        {/* The tabs scroll on their own, under the layers list's resizable box. */}
        <div className="sidebar-scroll">
          {/* Tabs stay mounted when hidden, so scroll and open sections survive switching. */}
          <div className="tab tiles-tab" hidden={tab !== "tiles"}>
            <TilesTab
              mirror={mirror}
              layer={active}
              terrain={terrain}
              wallType={wallType}
              openingType={openingType}
              painting={paintingTarget(state)}
              onPickTerrain={(id) => dispatch({ type: "terrain", id })}
              onPickWall={(id) => dispatch({ type: "wall", id })}
              onPickOpening={(id) => dispatch({ type: "opening", id })}
              plants={plants}
              onPickPlant={(plant, add) =>
                dispatch({ type: add ? "plantToggle" : "plant", plant })
              }
              onPlantBrush={(brush) => dispatch({ type: "plantBrush", brush })}
              run={run}
            />
          </div>

          <div className="tab" hidden={tab !== "props"}>
            <PropsTab onStartPlace={onStartPlace} run={run} />
          </div>

          <div className="tab" hidden={tab !== "lights"}>
            <LightsTab
              mirror={mirror}
              onStartPlace={onStartPlace}
              selected={tab === "lights" && inTab ? selectedObject : null}
              onSelect={onSelectObject}
              run={run}
            />
          </div>

          <div className="tab" hidden={tab !== "effects"}>
            <EffectsTab
              mirror={mirror}
              onStartPlace={onStartPlace}
              selected={tab === "effects" && inTab ? selectedObject : null}
              onSelect={onSelectObject}
              run={run}
            />
          </div>

          <div className="tab" hidden={tab !== "areas"}>
            <AreasTab
              mirror={mirror}
              selected={selectedArea}
              onSelect={(id) => dispatch({ type: "area", id, from: "tab" })}
              onDeleted={() => dispatch({ type: "deleted" })}
              onOpen={(id) => {
                dispatch({ type: "area", id, from: "tab" });
                setAreaPanel(true);
              }}
              overlay={view.areas}
              onToggleOverlay={() => dispatch({ type: "view", flag: "areas" })}
              run={run}
              onStatus={setStatus}
            />
            <PlayAreaSection
              mirror={mirror}
              painting={target === "barrier" && state.tool.kind !== "none"}
              onPaint={() => dispatch({ type: "target", target: "barrier" })}
              run={run}
            />
          </div>

          <div className="tab" hidden={tab !== "config"}>
            <ConfigTab mirror={mirror} run={run} />
          </div>
        </div>
      </aside>

      {state.options && object && !inTab && (
        <ObjectWindow
          mirror={mirror}
          object={object}
          onSelect={onSelectObject}
          run={run}
          onClose={() => dispatch({ type: "options" })}
        />
      )}

      {areaPanel && selectedArea !== null && tab === "areas" && (
        <AreaPanel
          key={selectedArea}
          mirror={mirror}
          id={selectedArea}
          state={state}
          dispatch={dispatch}
          run={run}
          onClose={() => setAreaPanel(false)}
        />
      )}
    </div>
  );
}

export default App;
