import { useEffect, useReducer, useRef, useState } from "react";
import { BookOpen, Map as MapIcon, Paperclip, Search, Settings, User, Workflow } from "lucide-react";
import { MapCanvas } from "../canvas/MapCanvas";
import { areaCenter } from "../canvas/areas";
import { ObjectWindow } from "../ObjectWindow";
import { api } from "../map/api";
import { characterName, editCharacter } from "../map/characters";
import { barePoint, objectName } from "../map/mirror";
import type { AreaId, CardOf, CharacterId, MapObject, ObjectId, SkillType } from "../map/types";
import { VIEW_KEYS, ViewToggles } from "../modes/ViewToggles";
import { useModeState } from "../modes/openMap";
import type { ModeProps } from "../modes/openMap";
import { isTyping } from "../modes/useMapKeys";
import { ConfigTab } from "../tabs/ConfigTab";
import { useLibrary } from "../tabs/ObjectInspector";
import { Board } from "./board/Board";
import type { BoardHandle } from "./board/Board";
import { findCard, missing } from "./board/edits";
import { HandoutMenu } from "./Handout";
import { HandoutsTab } from "./HandoutsTab";
import { PointCard } from "./PointCard";
import { PointsList } from "./PointsList";
import { SceneCard } from "./SceneCard";
import { TokensTab } from "./TokensTab";
import { NEW_POINT, POINT_DRAFT, deletePoint, editObject, pointArea } from "./edits";
import { linkObject } from "./handouts";
import { initialState, reduce, resume } from "./state";
import type { PrepareEvent } from "./state";
import "./prepare.css";

const TABS = [
  ["point", Search, "Point", "The selected point of interest"],
  ["scene", BookOpen, "Scene", "The selected area as the place of an investigation"],
  ["tokens", User, "Tokens", "PCs and NPCs"],
  ["handouts", Paperclip, "Handouts", "Files to give the players"],
  ["config", Settings, "Config", "Map settings"],
] as const;

/** Prepare mode: a finished map gets its points of interest and is set up for play (design/prepare.md). */
export function PrepareScreen({ openMap }: ModeProps) {
  const { mirror, run, setStatus } = openMap;
  const [state, dispatch] = useModeState(openMap, "prepare", reduce, initialState, resume);
  const { tab, snap, tokenSnap, placing, placingToken, view } = state;
  const board = useRef<BoardHandle>(null);
  const library = useLibrary();
  const [skills, setSkills] = useState<SkillType[]>([]);
  useEffect(() => run(api.skills().then(setSkills)), [run]);
  /** The handout menu of a prop without a description is open. */
  const [linking, setLinking] = useState(false);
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
    const characters = () => {
      refresh();
      dispatch({ type: "charactersChanged", exists: (id) => !!mirror.character(id) });
    };
    // What another mode removed.
    changed();
    characters();
    areas();
    return mirror.subscribe({ object: changed, structure: changed, props: refresh, area: areas, areaCell: refresh, character: characters, handouts: refresh, board: refresh, settings: refresh });
  }, [mirror]);

  const token = state.token === null ? undefined : mirror.character(state.token);
  usePrepareKeys(state.board, dispatch, () => {
    if (token?.at) return run(editCharacter(mirror, token.id, { at: null }));
    const o = state.object === null ? undefined : mirror.object(state.object);
    if (o && barePoint(o)) run(deletePoint(mirror, o.id));
  });

  const nameOf = (o: MapObject) => objectName(o, o.sprite ? library[o.sprite]?.name : undefined, o.particles ? library[o.particles.effect]?.name : undefined);
  const object = state.object === null ? undefined : mirror.object(state.object);
  const locked = !!object && !barePoint(object) && !!mirror.objectLayer(object.id)?.locked;
  const hasOptions = !state.board && !!object && !barePoint(object);
  const points = mirror
    .allObjects()
    .map(({ object }) => object)
    .filter((o) => o.point)
    .sort((a, b) => a.point!.number - b.point!.number);
  const select = (id: ObjectId | null) => {
    const o = id === null ? undefined : mirror.object(id);
    dispatch({ type: "object", id, area: o?.point ? pointArea(mirror, o) : undefined });
  };
  const showObject = (id: ObjectId) => {
    select(id);
    if (state.board) return board.current?.show({ Point: id });
    const o = mirror.object(id);
    if (o) openMap.view.current?.centerOn(o.pos);
  };
  const showArea = (id: AreaId) => {
    dispatch({ type: "area", id });
    if (state.board) return board.current?.show({ Area: id });
    const center = areaCenter(mirror, id);
    if (center) openMap.view.current?.centerOn(center);
  };
  const showToken = (id: CharacterId) => {
    dispatch({ type: "token", id });
    if (state.board) return board.current?.show({ Character: id });
    const at = mirror.character(id)?.at;
    if (at) openMap.view.current?.centerOn(at);
  };
  const area = state.area === null ? undefined : mirror.area(state.area);
  /** The selected area if it has no space on the map: new points can't land in it, so they are put in it. */
  const group = state.area !== null && !mirror.drawnAreas().has(state.area) ? mirror.area(state.area) : undefined;
  /** A card was picked on the board. */
  const selectCard = (of: CardOf | null) => {
    if (of === null) select(null);
    else if (of === "Map" || "Note" in of) return;
    else if ("Point" in of) select(of.Point);
    else if ("Area" in of) dispatch({ type: "area", id: of.Area });
    else if ("Character" in of) dispatch({ type: "token", id: of.Character });
    else dispatch({ type: "tab", tab: "handouts" });
  };
  const toBoard = state.board
    ? {
        has: (of: CardOf) => !!findCard(mirror, of),
        drop: (of: CardOf, x: number, y: number) => board.current?.place(of, x, y),
        missing: missing(mirror).length,
        placeMissing: () => board.current?.placeMissing(),
      }
    : undefined;
  const placeEnd = (err?: unknown) => {
    dispatch({ type: "placeEnd" });
    if (err) setStatus(String(err));
  };
  const newPoint = { ...NEW_POINT, area: group?.id ?? null };

  return (
    <>
      {state.board ? (
        <Board
          ref={board}
          mirror={mirror}
          openMap={openMap}
          skills={skills}
          nameOf={nameOf}
          selectedObject={state.object}
          onSelect={selectCard}
          onOpenMap={() => dispatch({ type: "board", on: false })}
          run={run}
        />
      ) : (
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
            viewRef={openMap.view}
            cameraRef={openMap.camera}
            pictureRef={openMap.picture}
            selectedObject={state.object}
            onSelectObject={select}
            optionsFor={hasOptions ? object.id : null}
            optionsOpen={state.options}
            onToggleOptions={() => dispatch({ type: "options" })}
            placing={placing}
            onPlaceEnd={placeEnd}
            tokens={{ selected: state.token === null ? [] : [state.token], onSelect: (id) => dispatch({ type: "token", id }), snap: tokenSnap, placing: placingToken, onPlaceEnd: placeEnd }}
          />
          <div className="canvas-hint">
            {placing
              ? `Drop on a prop to describe it, or on the map to mark a place${group ? `. It goes in ${group.name}` : ""}`
              : token
                ? placingToken !== null
                  ? `Drop on the map to place ${characterName(token)}`
                  : !token.at
                    ? `Drag ${characterName(token)} from the list onto the map to place it`
                    : tokenSnap
                      ? "Press S to move tokens freely"
                      : "Press S to snap tokens to the grid"
              : locked
                ? `${mirror.objectLayer(object!.id)!.name} is locked: only descriptions can change`
                : object
                  ? snap
                    ? "Snap mode: press S to move freely"
                    : "Press S to snap to the grid"
                  : "Drag props, points and tokens to move them. Click a door to open or shut it"}
          </div>
        </>
      )}

      <aside className="sidebar panels">
        <nav className="tabs" aria-label="View">
          <button className={state.board ? "" : "on"} aria-pressed={!state.board} title="Where things are (B)" onClick={() => dispatch({ type: "board", on: false })}>
            <MapIcon size={16} />
            <span>Map</span>
          </button>
          <button className={state.board ? "on" : ""} aria-pressed={state.board} title="What leads to what (B)" onClick={() => dispatch({ type: "board", on: true })}>
            <Workflow size={16} />
            <span>Board</span>
          </button>
        </nav>
        {!state.board && <ViewToggles view={view} onToggle={(flag) => dispatch({ type: "view", flag })} />}
        <PointsList
          mirror={mirror}
          points={points}
          nameOf={nameOf}
          selected={state.object}
          onSelect={showObject}
          onDelete={(id) => run(deletePoint(mirror, id))}
          selectedArea={state.area}
          onSelectArea={showArea}
          collapsed={state.collapsed}
          onToggleArea={(id) => dispatch({ type: "toggleArea", id })}
          outlines={view.areas}
          onToggleOutlines={() => dispatch({ type: "view", flag: "areas" })}
          board={toBoard}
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
          {tab === "config" ? (
            <div className="tab">
              <ConfigTab mirror={mirror} run={run} />
            </div>
          ) : tab === "tokens" ? (
            <div className="tab">
              <TokensTab
                mirror={mirror}
                selected={state.token}
                onSelect={(id) => dispatch({ type: "token", id })}
                onShow={showToken}
                onStartPlace={(id) => dispatch({ type: "placeToken", id })}
                snap={tokenSnap}
                board={toBoard}
                run={run}
              />
            </div>
          ) : tab === "handouts" ? (
            <div className="tab">
              <HandoutsTab
                mirror={mirror}
                points={points}
                prop={object?.point ? undefined : object}
                newPoint={newPoint}
                board={toBoard}
                nameOf={nameOf}
                onSelect={showObject}
                onSelectArea={showArea}
                run={run}
              />
            </div>
          ) : tab === "scene" ? (
            <div className="tab">
              {area ? (
                <SceneCard key={area.id} mirror={mirror} area={area} skills={skills} run={run} />
              ) : (
                <p className="note">Select an area to prepare it as an investigation scene. + Area makes one without space on the map.</p>
              )}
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
                  <span className="menu-anchor">
                    <button className="add" aria-haspopup="menu" onClick={() => setLinking(true)}>
                      Add handout
                    </button>
                    {linking && (
                      <HandoutMenu mirror={mirror} linked={[]} run={run} onClose={() => setLinking(false)} onPick={(files) => run(linkObject(mirror, object.id, files, newPoint))} />
                    )}
                  </span>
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

/** B (board or map), and on the map Esc, S (snap), Delete (a bare point; takes a token off the map) and the view flags; save, undo and redo work in every mode. */
function usePrepareKeys(board: boolean, dispatch: (e: PrepareEvent) => void, onDelete: () => void) {
  const ref = useRef({ board, onDelete });
  ref.current = { board, onDelete };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.altKey || e.repeat || isTyping(e.target)) return;
      const key = e.key.toLowerCase();
      if (key === "b" && !e.shiftKey) dispatch({ type: "board" });
      else if (ref.current.board)
        return; // the board has its own (board/Board.tsx)
      else if (e.shiftKey && VIEW_KEYS[key]) dispatch({ type: "view", flag: VIEW_KEYS[key] });
      else if (key === "escape") dispatch({ type: "escape" });
      else if (key === "s" && !e.shiftKey) dispatch({ type: "snap" });
      else if (key === "delete" || key === "backspace") ref.current.onDelete();
      else return;
      e.preventDefault();
      // A slider commits on key up; the shortcut's key up must not reach it.
      if (e.target instanceof HTMLInputElement) e.target.blur();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [dispatch]);
}
