import { useEffect, useReducer, useRef, useState } from "react";
import { Eye, EyeOff, MapPin, RotateCcw, Settings, User } from "lucide-react";
import { MapCanvas } from "../canvas/MapCanvas";
import { areaCenter } from "../canvas/areas";
import { ObjectWindow } from "../ObjectWindow";
import { api } from "../map/api";
import { characterName, newCharacter } from "../map/characters";
import { barePoint, objectName } from "../map/mirror";
import type { AreaId, Character, CharacterId, MapObject, ObjectId, SkillType } from "../map/types";
import { VIEW_KEYS, ViewToggles } from "../modes/ViewToggles";
import { useModeState } from "../modes/openMap";
import type { ModeProps } from "../modes/openMap";
import { isTyping } from "../modes/useMapKeys";
import { PointCard } from "../prepare/PointCard";
import { SceneCard } from "../prepare/SceneCard";
import { TokenList } from "../prepare/TokenList";
import { editObject, pointArea } from "../prepare/edits";
import { ReadOnly } from "../prepare/readOnly";
import { endScene } from "../session/edits";
import { PoolCount } from "../session/sheet/PlayerStats";
import { SheetWindow } from "../session/sheet/SheetWindow";
import { ConfigTab } from "../tabs/ConfigTab";
import { useLibrary } from "../tabs/ObjectInspector";
import { useListHeight } from "../useListHeight";
import { Places } from "./Places";
import { TokenPanel } from "./TokenPanel";
import { editTokens, isLit, step, switched } from "./edits";
import { initialState, reduce, resume } from "./state";
import type { PlayEvent } from "./state";
import "../prepare/prepare.css";
import "./play.css";

const TABS = [
  ["token", User, "Token", "The selected PC or NPC"],
  ["places", MapPin, "Places", "Areas and their points of interest"],
  ["config", Settings, "Config", "Time, weather and Looks"],
] as const;

/** Play mode, the GM's side: a session's map at the table (design/play.md). */
export function PlayScreen({ openMap, topBar }: ModeProps) {
  const { mirror, run, setStatus } = openMap;
  const [state, dispatch] = useModeState(openMap, "play", reduce, initialState, resume);
  const { tab, snap, tokenSnap, tokens, placing, view } = state;
  const library = useLibrary();
  const { height, handle } = useListHeight("gmkit.playTokensHeight", 240);
  const [skills, setSkills] = useState<SkillType[]>([]);
  useEffect(() => run(api.skills().then(setSkills)), [run]);
  const [added, setAdded] = useState<CharacterId | null>(null);
  const [sheet, setSheet] = useState<{ id: CharacterId; place: [number, number] } | null>(null);

  // The map is read from the mirror on every render; a change of any part asks for one.
  const [, refresh] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    const changed = () => {
      refresh();
      dispatch({ type: "changed", token: (id) => !!mirror.character(id), object: (id) => !!mirror.object(id), area: (id) => !!mirror.area(id) });
    };
    changed(); // what another mode removed
    return mirror.subscribe({ object: changed, structure: changed, area: changed, character: changed, props: refresh, areaCell: refresh, handouts: refresh });
  }, [mirror]);

  const takeOff = () => run(editTokens(mirror, tokens, (c) => c.at && { at: null }));
  usePlayKeys(dispatch, (by) => tokens.length > 0 && run(step(mirror, tokens, by, tokenSnap)), takeOff);

  const nameOf = (o: MapObject) => objectName(o, o.sprite ? library[o.sprite]?.name : undefined, o.particles ? library[o.particles.effect]?.name : undefined);
  const object = state.object === null ? undefined : mirror.object(state.object);
  const hasOptions = !!object && !barePoint(object);
  const lit = object && isLit(object);
  const area = state.area === null ? undefined : mirror.area(state.area);
  const token = tokens.length === 1 ? mirror.character(tokens[0]) : undefined;
  const sheetOf = sheet && mirror.character(sheet.id);

  const select = (id: ObjectId | null) => {
    const o = id === null ? undefined : mirror.object(id);
    dispatch({ type: "object", id, area: o?.point ? pointArea(mirror, o) : undefined });
  };
  const showObject = (id: ObjectId) => {
    select(id);
    const o = mirror.object(id);
    if (o) openMap.view.current?.centerOn(o.pos);
  };
  const showArea = (id: AreaId) => {
    dispatch({ type: "area", id });
    const center = areaCenter(mirror, id);
    if (center) openMap.view.current?.centerOn(center);
  };
  const addNpc = () => {
    const c = newCharacter(mirror, "Npc");
    run(mirror.saveCharacter(null, c));
    setAdded(c.id);
    dispatch({ type: "token", id: c.id, add: false });
  };
  const scene = endScene(mirror.characters);

  const rowEnd = (c: Character) => (
    <>
      {c.kind === "Pc" && c.sheet && (
        <>
          <PoolCount name="PV" pool={c.sheet.pv} />
          <PoolCount name="PD" pool={c.sheet.pd} />
        </>
      )}
      <button
        className={`icon hide${c.hidden ? " off" : ""}`}
        title={c.hidden ? "Hidden from players. Click to show it" : "Hide it from players"}
        aria-pressed={c.hidden}
        onClick={(e) => {
          e.stopPropagation();
          run(editTokens(mirror, [c.id], () => ({ hidden: !c.hidden })));
        }}
      >
        {c.hidden ? <EyeOff size={14} /> : <Eye size={14} />}
      </button>
    </>
  );

  return (
    <>
      {topBar(
        <button
          className="icon"
          disabled={!scene.length}
          title={scene.length ? "Empties the boxes of every ability on every ficha (Ímpeto, Análise, once per scene)" : "No ability has boxes filled"}
          onClick={() => run(mirror.saveCharacters(scene))}
        >
          <RotateCcw size={16} />
          <span>End scene</span>
        </button>,
      )}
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
        playing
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
        lit={lit}
        onSwitch={() => object && run(editObject(mirror, object.id, (o) => switched(o, !lit)))}
        placing={null}
        onPlaceEnd={() => {}}
        tokens={{
          selected: tokens,
          several: true,
          onSelect: (id, add) => dispatch({ type: "token", id, add }),
          snap: tokenSnap,
          placing,
          onPlaceEnd: (err) => {
            dispatch({ type: "placeEnd" });
            if (err) setStatus(String(err));
          },
        }}
      />
      <div className="canvas-hint">
        {placing !== null
          ? "Drop it on the map to place it"
          : token && !token.at
            ? `Drag ${characterName(token)} from the list onto the map to place it`
            : tokens.length
              ? `Drag, or step with the arrow keys. ${tokenSnap ? "Press S to move freely" : "Press S to snap to the grid"}`
              : object
                ? snap
                  ? "Snap mode: press S to move freely"
                  : "Press S to snap to the grid"
                : "Drag tokens to move them, Shift + click selects several. Click a door to open or shut it, a lamp for its switch"}
      </div>

      <aside className="sidebar panels play">
        <ViewToggles view={view} onToggle={(flag) => dispatch({ type: "view", flag })} />
        <div className="tokens-tab play-tokens" style={{ height }}>
          <TokenList
            mirror={mirror}
            selected={tokens}
            onClick={(id, e) => {
              dispatch({ type: "token", id, add: e.shiftKey });
              const at = mirror.character(id)?.at;
              if (at && !e.shiftKey) openMap.view.current?.centerOn(at);
            }}
            onStartPlace={(id) => dispatch({ type: "placeStart", id })}
            // A player is added on the session's screen, where it gets its ficha.
            onAdd={{ Npc: addNpc }}
            end={rowEnd}
          />
        </div>
        <div className="resize-bar" title="Drag to resize the list" {...handle} />
        <nav className="tabs" role="tablist">
          {TABS.map(([t, Icon, label, title]) => (
            <button key={t} role="tab" aria-selected={tab === t} className={tab === t ? "on" : ""} onClick={() => dispatch({ type: "tab", tab: t })} title={title}>
              <Icon size={16} />
              <span>{label}</span>
            </button>
          ))}
        </nav>
        <div className="sidebar-scroll">
          <div className="tab">
            {tab === "config" ? (
              <ConfigTab mirror={mirror} mode="play" run={run} />
            ) : tab === "places" ? (
              <>
                <Places
                  mirror={mirror}
                  nameOf={nameOf}
                  object={state.object}
                  onObject={showObject}
                  area={state.area}
                  onArea={showArea}
                  collapsed={state.collapsed}
                  onToggleArea={(id) => dispatch({ type: "toggleArea", id })}
                  outlines={view.areas}
                  onToggleOutlines={() => dispatch({ type: "view", flag: "areas" })}
                  run={run}
                />
                <ReadOnly value={true}>
                  {object?.point ? (
                    <PointCard key={object.id} mirror={mirror} object={object} fallback={nameOf({ ...object, name: null })} skills={skills} onSkills={setSkills} run={run} />
                  ) : (
                    area && <SceneCard key={area.id} mirror={mirror} area={area} skills={skills} run={run} />
                  )}
                </ReadOnly>
              </>
            ) : (
              <TokenPanel
                mirror={mirror}
                selected={tokens}
                onSelect={(id) => dispatch({ type: "token", id, add: false })}
                added={added}
                snap={tokenSnap}
                onOpenSheet={(id) => setSheet({ id, place: [Math.max(10, (innerWidth - 440 - 1060) / 2), 56] })}
                run={run}
              />
            )}
          </div>
        </div>
      </aside>

      {state.options && hasOptions && <ObjectWindow mirror={mirror} object={object} fixed onSelect={select} run={run} onClose={() => dispatch({ type: "options" })} />}
      {sheetOf?.sheet && (
        <SheetWindow
          key={sheetOf.id}
          cast={mirror}
          character={sheetOf}
          skills={skills}
          place={sheet!.place}
          onPlace={(place) => setSheet({ id: sheetOf.id, place })}
          onFront={() => {}}
          onClose={() => setSheet(null)}
          run={run}
        />
      )}
    </>
  );
}

const ARROWS: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };

/** Arrows (the selected tokens step a cell), Delete (takes them off the map), Esc, S (snap) and the view flags; save, undo and redo work in every mode. */
function usePlayKeys(dispatch: (e: PlayEvent) => void, onStep: (by: [number, number]) => void, onDelete: () => void) {
  const ref = useRef({ onStep, onDelete });
  ref.current = { onStep, onDelete };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.altKey || isTyping(e.target)) return;
      const key = e.key.toLowerCase();
      // Sliders and dials have the arrows while they are in use.
      if (ARROWS[e.key] && e.target === document.body) ref.current.onStep(ARROWS[e.key]);
      else if (e.repeat) return;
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
