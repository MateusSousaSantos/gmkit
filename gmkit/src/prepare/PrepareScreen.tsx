import { useEffect, useReducer, useRef, useState } from "react";
import { Search, Settings } from "lucide-react";
import { MapCanvas } from "../canvas/MapCanvas";
import { areaCenter } from "../canvas/areas";
import { ObjectWindow } from "../ObjectWindow";
import { api } from "../map/api";
import { barePoint, objectName } from "../map/mirror";
import type { AreaId, MapObject, ObjectId, SkillType } from "../map/types";
import { VIEW_KEYS, ViewToggles } from "../modes/ViewToggles";
import { useModeState } from "../modes/session";
import type { ModeProps } from "../modes/session";
import { isTyping } from "../modes/useMapKeys";
import { ConfigTab } from "../tabs/ConfigTab";
import { useLibrary } from "../tabs/ObjectInspector";
import { PointCard } from "./PointCard";
import { PointsList } from "./PointsList";
import { NEW_POINT, POINT_DRAFT, deletePoint, editObject, pointArea } from "./edits";
import { initialState, reduce, resume } from "./state";
import type { PrepareEvent } from "./state";
import "./prepare.css";

const TABS = [
  ["point", Search, "Point", "The selected point of interest"],
  ["map", Settings, "Map", "Map settings"],
] as const;

/** Prepare mode: a finished map gets its points of interest and is set up for play (design/prepare.md). */
export function PrepareScreen({ session }: ModeProps) {
  const { mirror, run, setStatus } = session;
  const [state, dispatch] = useModeState(session, "prepare", reduce, initialState, resume);
  const { tab, snap, placing, view } = state;
  const library = useLibrary();
  const [skills, setSkills] = useState<SkillType[]>([]);
  useEffect(() => run(api.skills().then(setSkills)), [run]);
  const saveSkills = (list: SkillType[]) => run(api.setSkills(list).then(setSkills));

  // Objects are read from the mirror on every render; a change of any asks for one.
  const [, refresh] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    const changed = () => {
      refresh();
      dispatch({ type: "objectsChanged", exists: (id) => !!mirror.object(id) });
    };
    const areas = () => {
      refresh();
      dispatch({ type: "areasChanged", exists: (id) => !!mirror.area(id) });
    };
    // What another mode removed.
    changed();
    areas();
    return mirror.subscribe({ object: changed, structure: changed, props: refresh, area: areas, areaCell: refresh });
  }, [mirror]);

  usePrepareKeys(dispatch, () => {
    const o = state.object === null ? undefined : mirror.object(state.object);
    if (o && barePoint(o)) run(deletePoint(mirror, o.id));
  });

  const nameOf = (o: MapObject) => objectName(o, o.sprite ? library[o.sprite]?.name : undefined, o.particles ? library[o.particles.effect]?.name : undefined);
  const object = state.object === null ? undefined : mirror.object(state.object);
  const locked = !!object && !barePoint(object) && !!mirror.objectLayer(object.id)?.locked;
  const hasOptions = !!object && !barePoint(object);
  const points = mirror
    .allObjects()
    .map(({ object }) => object)
    .filter((o) => o.point)
    .sort((a, b) => a.point!.number - b.point!.number);
  const select = (id: ObjectId | null) => {
    const o = id === null ? undefined : mirror.object(id);
    dispatch({ type: "object", id, area: o?.point ? pointArea(mirror, o) : undefined });
  };
  /** The selected area if it has no space on the map: new points can't land in it, so they are put in it. */
  const group = state.area !== null && !mirror.drawnAreas().has(state.area) ? mirror.area(state.area) : undefined;
  const newPoint = { ...NEW_POINT, area: group?.id ?? null };

  return (
    <>
      <MapCanvas
        mirror={mirror}
        // No tool: a click selects, a drag moves, and doors open and shut.
        brush={{
          layer: mirror.layers[mirror.layers.length - 1]?.id ?? 0,
          terrain: null,
          shape: "none",
          target: "props",
          wall: null,
          opening: 0,
          plants: { mix: [], size: 1, density: 1 },
          snap,
          area: state.area,
          erase: false,
        }}
        points="full"
        showAreas={view.areas}
        outlineAreas
        roofs={view.roofs}
        showBarrier={view.barrier}
        showGrid={view.grid}
        lighting={view.lighting}
        effects={view.effects}
        crowns={view.crowns}
        onStatus={setStatus}
        viewRef={session.view}
        cameraRef={session.camera}
        selectedObject={state.object}
        onSelectObject={select}
        optionsFor={hasOptions ? object.id : null}
        optionsOpen={state.options}
        onToggleOptions={() => dispatch({ type: "options" })}
        placing={placing}
        onPlaceEnd={(err) => {
          dispatch({ type: "placeEnd" });
          if (err) setStatus(String(err));
        }}
      />
      <div className="canvas-hint">
        {placing
          ? `Drop on a prop to describe it, or on the map to mark a place${group ? `. It goes in ${group.name}` : ""}`
          : locked
            ? `${mirror.objectLayer(object!.id)!.name} is locked: only descriptions can change`
            : object
              ? snap
                ? "Snap mode: press S to move freely"
                : "Press S to snap to the grid"
              : "Drag props and points to move them. Click a door to open or shut it"}
      </div>

      <aside className="sidebar panels">
        <ViewToggles view={view} onToggle={(flag) => dispatch({ type: "view", flag })} />
        <PointsList
          mirror={mirror}
          points={points}
          nameOf={nameOf}
          selected={state.object}
          onSelect={(id) => {
            select(id);
            const o = mirror.object(id);
            if (o) session.view.current?.centerOn(o.pos);
          }}
          onDelete={(id) => run(deletePoint(mirror, id))}
          selectedArea={state.area}
          onSelectArea={(id: AreaId) => {
            dispatch({ type: "area", id });
            const center = areaCenter(mirror, id);
            if (center) session.view.current?.centerOn(center);
          }}
          collapsed={state.collapsed}
          onToggleArea={(id) => dispatch({ type: "toggleArea", id })}
          outlines={view.areas}
          onToggleOutlines={() => dispatch({ type: "view", flag: "areas" })}
          onStartPlace={() => dispatch({ type: "placeStart", draft: { ...POINT_DRAFT, point: newPoint } })}
          run={run}
        />
        <nav className="tabs" role="tablist">
          {TABS.map(([t, Icon, label, title]) => (
            <button key={t} role="tab" aria-selected={tab === t} className={tab === t ? "on" : ""} onClick={() => dispatch({ type: "tab", tab: t })} title={title}>
              <Icon size={16} />
              <span>{label}</span>
            </button>
          ))}
        </nav>
        <div className="sidebar-scroll">
          {tab === "map" ? (
            <div className="tab">
              <ConfigTab mirror={mirror} run={run} />
            </div>
          ) : (
            <div className="tab">
              {object?.point ? (
                <PointCard key={object.id} mirror={mirror} object={object} fallback={nameOf({ ...object, name: null })} skills={skills} onSkills={saveSkills} run={run} />
              ) : object ? (
                <div className="no-point">
                  <span>{nameOf(object)} has no description.</span>
                  <button className="add" onClick={() => run(editObject(mirror, object.id, (o) => ({ ...o, point: newPoint })))}>
                    Add description
                  </button>
                </div>
              ) : (
                <p className="note">Select a point or a prop to read and write its description.</p>
              )}
            </div>
          )}
        </div>
      </aside>

      {state.options && hasOptions && <ObjectWindow mirror={mirror} object={object} fixed onSelect={select} run={run} onClose={() => dispatch({ type: "options" })} />}
    </>
  );
}

/** Esc, S (snap), Delete (a bare point) and the view flags; save, undo and redo work in every mode. */
function usePrepareKeys(dispatch: (e: PrepareEvent) => void, onDelete: () => void) {
  const ref = useRef(onDelete);
  ref.current = onDelete;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.altKey || e.repeat || isTyping(e.target)) return;
      const key = e.key.toLowerCase();
      if (e.shiftKey && VIEW_KEYS[key]) dispatch({ type: "view", flag: VIEW_KEYS[key] });
      else if (key === "escape") dispatch({ type: "escape" });
      else if (key === "s" && !e.shiftKey) dispatch({ type: "snap" });
      else if (key === "delete" || key === "backspace") ref.current();
      else return;
      e.preventDefault();
      // A slider commits on key up; the shortcut's key up must not reach it.
      if (e.target instanceof HTMLInputElement) e.target.blur();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [dispatch]);
}
