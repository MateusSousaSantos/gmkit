import { useEffect, useRef } from "react";
import type { RefObject } from "react";
import { Application } from "pixi.js";
import { MapView } from "./MapView";
import { tokenObject } from "./tokens";
import type { Camera, MapPicture } from "./MapView";
import type { PointStyle } from "./points";
import { ObjectButton } from "./ObjectButton";
import { api } from "../map/api";
import { barePoint, lightOf, objectPoint } from "../map/mirror";
import type { LayerMirror, MapMirror } from "../map/mirror";
import { editCharacter, snapToken } from "../map/characters";
import type { AreaCell, AreaId, Cell, Character, CharacterId, Command, EdgeChange, EdgeCoord, EdgeWall, LayerId, MapObject, ObjectDraft, ObjectId, Opening, OpeningType, OpeningTypeId, Plant, PlayCell, TerrainId } from "../map/types";
import { PlantEdits, PlantStroke, plantAt } from "../map/plants";
import type { PlantBrush } from "../map/plants";
import { isTyping } from "../modes/useMapKeys";
import { MAX_OPEN } from "../map/types";
import { dragOpening, newOpening, openingAt, wallEdgeAt } from "./openings";
import type { OpeningHit } from "./openings";
import { cellPieces, connectedWalls, edgeKey, nearestEdge, rectOutline, samplePath, vertexPath, wallAt } from "./walls";

export interface Brush {
  layer: LayerId;
  /** Terrain painted by the left button; `null` erases. Right button always erases. */
  terrain: TerrainId | null;
  /** Freehand strokes, a dragged rectangle, a flood fill bounded by the view, the terrain picker,
   * or no tool (the left button only moves props and lights). */
  shape: "free" | "rect" | "fill" | "pick" | "none";
  /** Paint cells, draw edge walls along grid lines (design/walls.md), brush grass and trees (design/plants.md), or select and edit props and lights
   * (design/hierarchy.md); both of those act on any object. Barrier paints the playable area (design/fog-barrier.md). */
  target: "tiles" | "walls" | "openings" | "plants" | "props" | "lights" | "effects" | "areas" | "barrier";
  /** Wall placed by the left button in walls mode (a click places a single on a corner, a drag places walls);
   * `null` erases. Erasing works on cells in both modes and removes only their tiles (and the props on them);
   * an erase (freehand, rectangle or bucket) that starts on a wall or single removes only wall pieces. */
  wall: EdgeWall | null;
  /** The door or window put into walls in openings mode (design/openings.md). */
  opening: OpeningTypeId;
  plants: PlantBrush;
  /** Objects snap to the grid and radii to whole tiles; otherwise they move freely. */
  snap: boolean;
  /** Areas mode (design/areas.md): the selected area, which Paint and Rectangle add cells to. */
  area: AreaId | null;
  /** Erase mode. In areas it removes cells from their area; the bucket then clears one area's connected cells. */
  erase: boolean;
}

/** PCs and NPCs on the map, in modes that work with them (design/tokens.md). */
export interface TokenInput {
  selected: CharacterId[];
  /** `add`: it joins the others, or leaves them. */
  onSelect(id: CharacterId, add: boolean): void;
  /** Shift + click selects several, which then move together. */
  several?: boolean;
  snap: boolean;
  /** The one being dragged in from the list; dropping it on the map places it there. */
  placing: CharacterId | null;
  onPlaceEnd(error?: unknown): void;
}

interface Props {
  mirror: MapMirror;
  brush: Brush;
  /** Debug overlay of blocking edges. */
  showEdges?: boolean;
  /** Grid lines over the map (Shift+G). */
  showGrid: boolean;
  /** Lighting preview (design/lighting.md). */
  lighting: boolean;
  /** Particles and weather animate (design/particles.md). */
  effects: boolean;
  /** Tree crowns (design/trees.md). */
  crowns: boolean;
  selectedObject: ObjectId | null;
  /** An object was clicked, placed, or the selection cleared. */
  onSelectObject(id: ObjectId | null): void;
  /** The object that gets the options button beside it, if any (design/hierarchy.md). */
  optionsFor: ObjectId | null;
  /** Its options window is open. */
  optionsOpen: boolean;
  onToggleOptions(): void;
  /** An object being dragged in from a tab; dropping it on the map places it on top of the active layer. */
  placing: ObjectDraft | null;
  /** The drag from the panel ended (dropped or cancelled). */
  onPlaceEnd(error?: unknown): void;
  /** The picker (or Alt + click) hit a painted cell on `layer`. */
  onPick?(layer: LayerId, terrain: TerrainId): void;
  /** The picker hit a wall piece on `layer` while drawing walls. */
  onPickWall?(layer: LayerId, wall: EdgeWall): void;
  /** The picker hit a door or window on `layer` while placing them. */
  onPickOpening?(layer: LayerId, id: OpeningTypeId): void;
  /** The picker hit a tree or tuft on `layer` while painting plants. */
  onPickPlant?(layer: LayerId, plant: Plant): void;
  /** Area overlay toggle (design/areas.md). */
  showAreas?: boolean;
  /** Only their outlines, so the map stays readable (Prepare mode). */
  outlineAreas?: boolean;
  /** Roofs toggle. */
  roofs: boolean;
  /** Fog outside the playable area (design/fog-barrier.md). */
  showBarrier: boolean;
  /** The picker (or Alt + click) hit an area. */
  onPickArea?(id: AreaId): void;
  /** The bucket made or filled an area. */
  onDetectArea?(id: AreaId): void;
  /** A message for the status bar (e.g. a room that is not enclosed). */
  onStatus(message: string): void;
  /** How points of interest are marked (design/prepare.md). */
  points?: PointStyle;
  /** At the table (design/play.md): doors on locked layers open too, and opening one keeps the selection. */
  playing?: boolean;
  /** Whether the selected object's light or effect is on; it then gets a switch beside it. */
  lit?: boolean;
  onSwitch?(): void;
  /** Left out: tokens are not shown. */
  tokens?: TokenInput;
  /** The camera starts here, and is left here for the next mode (design/modes.md). */
  cameraRef?: RefObject<Camera | null>;
  /** Gets the map's picture when the canvas closes, for screens without one (design/board.md). */
  pictureRef?: RefObject<Promise<MapPicture | null> | null>;
  /** Filled with the map view while mounted, e.g. to render the gallery thumbnail on save. */
  viewRef?: RefObject<MapView | null>;
}

/** Lucide's pipette, outlined so it shows on light and dark tiles; the hotspot is its tip. */
const PICK_CURSOR = (() => {
  const paths = [
    "m12 9-8.414 8.414A2 2 0 0 0 3 18.828v1.344a2 2 0 0 1-.586 1.414A2 2 0 0 1 3.828 21h1.344a2 2 0 0 0 1.414-.586L15 12",
    "m18 9 .4.4a1 1 0 1 1-3 3l-3.8-3.8a1 1 0 1 1 3-3l.4.4 3.4-3.4a1 1 0 1 1 3 3z",
    "m2 22 .414-.414",
  ]
    .map((d) => `<path d="${d}"/>`)
    .join("");
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke-linecap="round" stroke-linejoin="round">` +
    `<g stroke="#000" stroke-width="4">${paths}</g><g stroke="#fff" stroke-width="2">${paths}</g></svg>`;
  return `url("data:image/svg+xml,${encodeURIComponent(svg)}") 2 22, crosshair`;
})();

/** The fog barrier is see-through while its cells can be painted. */
const paintsBarrier = (b: Brush) => b.target === "barrier" && b.shape !== "none";

/** Hosts the Pixi app and turns pointer input into camera moves and paint strokes. */
export function MapCanvas(props: Props) {
  const { mirror, brush, showEdges = false, showAreas = false, outlineAreas = false, points = "small", showGrid, lighting, effects, selectedObject, onSelectObject, placing, onPlaceEnd, roofs, showBarrier, crowns, optionsFor, optionsOpen, onToggleOptions, lit, onSwitch, tokens } = props;
  const propsRef = useRef(props);
  propsRef.current = props;
  const host = useRef<HTMLDivElement>(null);
  const brushRef = useRef(brush);
  brushRef.current = brush;
  const updateCursor = useRef<() => void>(null);
  const inputRef = useRef<ReturnType<typeof attachInput>>(null);
  const onPlaceEndRef = useRef(onPlaceEnd);
  onPlaceEndRef.current = onPlaceEnd;
  const ownView = useRef<MapView>(null);
  const view = props.viewRef ?? ownView;
  const showEdgesRef = useRef(showEdges);
  showEdgesRef.current = showEdges;
  const showGridRef = useRef(showGrid);
  showGridRef.current = showGrid;
  const lightingRef = useRef(lighting);
  lightingRef.current = lighting;
  const effectsRef = useRef(effects);
  effectsRef.current = effects;
  const selectedRef = useRef(selectedObject);
  selectedRef.current = selectedObject;
  const onSelectObjectRef = useRef(onSelectObject);
  onSelectObjectRef.current = onSelectObject;

  useEffect(() => {
    const el = host.current!;
    const app = new Application();
    let cleanup: (() => void) | undefined;
    let cancelled = false;

    app
      .init({
        resizeTo: el,
        preference: "webgl",
        background: "#1b1d22",
        autoDensity: true,
        resolution: devicePixelRatio,
        roundPixels: true,
      })
      .then(() => {
        if (cancelled) return app.destroy(true);
        el.appendChild(app.canvas);
        const v = (view.current = new MapView(app, mirror));
        v.setShowEdges(showEdgesRef.current);
        v.setShowGrid(showGridRef.current);
        v.setLighting(lightingRef.current);
        v.setEffects(effectsRef.current);
        v.setCrowns(propsRef.current.crowns);
        v.setSelectedObject(selectedRef.current);
        v.setPointStyle(points);
        v.setTokens(!!propsRef.current.tokens);
        v.setSelectedTokens(propsRef.current.tokens?.selected ?? []);
        const camera = propsRef.current.cameraRef;
        if (camera?.current) v.setCamera(camera.current);
        const input = attachInput(
          app.canvas,
          v,
          mirror,
          () => brushRef.current,
          (l, t) => propsRef.current.onPick?.(l, t),
          (l, w) => propsRef.current.onPickWall?.(l, w),
          (l, o) => propsRef.current.onPickOpening?.(l, o),
          (l, p) => propsRef.current.onPickPlant?.(l, p),
          () => selectedRef.current,
          (id) => onSelectObjectRef.current(id),
          (id) => propsRef.current.onPickArea?.(id),
          (id) => propsRef.current.onDetectArea?.(id),
          (msg) => propsRef.current.onStatus(msg),
          () => propsRef.current.tokens,
          () => !!propsRef.current.playing,
        );
        v.setAreaOverlay(propsRef.current.showAreas ?? false, propsRef.current.brush.area, !propsRef.current.outlineAreas);
        v.setRoofs(propsRef.current.roofs);
        v.setBarrier(propsRef.current.showBarrier, paintsBarrier(propsRef.current.brush));
        updateCursor.current = input.updateCursor;
        inputRef.current = input;
        // `resizeTo` only follows window resizes; this also catches layout changes (sidebars).
        const resize = new ResizeObserver(() => app.resize());
        resize.observe(el);
        cleanup = () => {
          resize.disconnect();
          input.detach();
          updateCursor.current = null;
          inputRef.current = null;
          if (camera) camera.current = v.getCamera();
          const pictures = propsRef.current.pictureRef;
          // Closed before its art came: the picture before is the better one.
          if (pictures && v.ready) {
            const last = pictures.current;
            pictures.current = v.thumbnail().catch(() => last);
          }
          v.destroy();
          view.current = null;
          app.destroy(true, { children: true });
        };
      });

    return () => {
      cancelled = true;
      cleanup?.();
    };
  }, [mirror]);

  useEffect(() => view.current?.setShowEdges(showEdges), [showEdges]);
  useEffect(() => view.current?.setShowGrid(showGrid), [showGrid]);
  useEffect(() => view.current?.setLighting(lighting), [lighting]);
  useEffect(() => view.current?.setEffects(effects), [effects]);
  useEffect(() => view.current?.setCrowns(crowns), [crowns]);
  useEffect(() => view.current?.setSelectedObject(selectedObject), [selectedObject]);
  const selectedTokens = tokens?.selected.join();
  useEffect(() => view.current?.setSelectedTokens(propsRef.current.tokens?.selected ?? []), [selectedTokens]);
  useEffect(() => updateCursor.current?.(), [brush.shape, brush.layer, brush.target, brush.area, brush.erase]);
  useEffect(() => view.current?.setAreaOverlay(showAreas, brush.area, !outlineAreas), [showAreas, brush.area, outlineAreas]);
  useEffect(() => view.current?.setRoofs(roofs), [roofs]);
  const paintingBarrier = paintsBarrier(brush);
  useEffect(() => view.current?.setBarrier(showBarrier, paintingBarrier), [showBarrier, paintingBarrier]);

  // Dragging a prop, light or token from a tab: follow the pointer anywhere in the window, drop on release.
  const token = tokens?.placing ?? null;
  useEffect(() => {
    if (!placing && token === null) return;
    const hover = (x: number, y: number, on: boolean) =>
      token !== null ? inputRef.current?.tokenHover(x, y, on ? token : null) : inputRef.current?.placeHover(x, y, on ? placing : null);
    const drop = (x: number, y: number) => (token !== null ? inputRef.current?.tokenDrop(x, y, token) : inputRef.current?.placeDrop(x, y, placing!));
    const end = (err?: unknown) => (token !== null ? propsRef.current.tokens?.onPlaceEnd(err) : onPlaceEndRef.current(err));
    // Pointer events can still arrive between the drop and React removing these listeners;
    // without this guard they would bring the ghost back.
    let done = false;
    const move = (e: PointerEvent) => {
      if (!done) hover(e.clientX, e.clientY, true);
    };
    const up = (e: PointerEvent) => {
      if (done) return;
      done = true;
      const dropped = drop(e.clientX, e.clientY);
      if (dropped) dropped.then(() => end(), end);
      else end();
    };
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || done) return;
      done = true;
      hover(0, 0, false);
      end();
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("keydown", key);
    document.body.classList.add("placing-object");
    return () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("keydown", key);
      document.body.classList.remove("placing-object");
      hover(0, 0, false);
    };
  }, [placing, token]);

  return (
    <div ref={host} className="map-canvas">
      {optionsFor !== null && <ObjectButton view={view} id={optionsFor} open={optionsOpen} onToggle={onToggleOptions} lit={lit} onSwitch={onSwitch} />}
    </div>
  );
}

type RingPart = "bright" | "dim" | "radius";

/** An object's light or effect with one of its radius rings dragged to a world point. */
function dragRing(o: MapObject, part: RingPart, [x, y]: [number, number], snap: boolean): Pick<MapObject, "light"> | Pick<MapObject, "particles"> | null {
  if (part === "radius") {
    // Whole tiles in snap mode, else tenths.
    const fx = o.particles;
    if (!fx) return null;
    const [cx, cy] = objectPoint(o, fx.offset);
    const raw = Math.min(20, Math.hypot(x - cx, y - cy));
    return { particles: { ...fx, radius: snap ? Math.round(raw) : Math.round(raw * 10) / 10 } };
  }
  const light = lightOf(o);
  const l = o.light;
  if (!light || !l) return null;
  let r = Math.hypot(x - light.pos[0], y - light.pos[1]);
  r = snap ? Math.max(part === "dim" ? 1 : 0, Math.round(r)) : Math.round(r * 10) / 10;
  // Bright pushes dim out and dim pulls bright in, so 0 ≤ bright ≤ dim holds.
  return { light: part === "dim" ? { ...l, dim: r, bright: Math.min(l.bright, r) } : { ...l, bright: r, dim: Math.max(l.dim, r) } };
}

function attachInput(
  canvas: HTMLCanvasElement,
  view: MapView,
  mirror: MapMirror,
  getBrush: () => Brush,
  onPick: (layer: LayerId, terrain: TerrainId) => void,
  onPickWall: (layer: LayerId, wall: EdgeWall) => void,
  onPickOpening: (layer: LayerId, id: OpeningTypeId) => void,
  onPickPlant: (layer: LayerId, plant: Plant) => void,
  getSelected: () => ObjectId | null,
  onSelectObject: (id: ObjectId | null) => void,
  onPickArea: (id: AreaId) => void,
  onDetectArea: (id: AreaId) => void,
  onStatus: (message: string) => void,
  getTokens: () => TokenInput | undefined,
  playing: () => boolean,
) {
  let spaceHeld = false;
  let panning = false;
  let stroke: {
    layer: LayerId;
    terrain: TerrainId | null;
    shape: Exclude<Brush["shape"], "pick" | "none">;
    cells: Map<string, Cell>;
    /** Objects removed by erasing the cells under them, with their index for rollback. */
    objects: Map<ObjectId, { object: MapObject; index: number }>;
    /** Grass and trees removed with the cells under them. */
    plants: PlantEdits;
    start: [number, number];
    last: [number, number];
  } | null = null;
  /** Drag along grid lines (free) or between two vertices (rect); a click without moving places a single. */
  let wallStroke: {
    layer: LayerId;
    wall: EdgeWall;
    rect: boolean;
    edges: Map<string, EdgeChange>;
    /** Pointer position at the press, in tile units. */
    at: [number, number];
    start: [number, number];
    last: [number, number];
    moved: boolean;
  } | null = null;
  /** An erase that started on a wall: removes only wall pieces. Freehand takes those it passes over;
   * a rectangle (`rect` = start cell) takes those on the cells it covers. */
  let wallErase: { layer: LayerId; edges: Map<string, EdgeChange>; last: [number, number]; rect?: [number, number] } | null = null;
  /** A press on a door (it opens or shuts, or follows the drag), on a wall (a new one goes in), or a drag that
   * puts windows in or takes openings out along a wall (design/openings.md). */
  let openingStroke: {
    layer: LayerId;
    edges: Map<string, EdgeChange>;
    last: [number, number];
    /** The pressed door: as it was, where it was pressed, and whether it was there before the press. */
    door?: { hit: OpeningHit; motion: OpeningType["motion"]; at: [number, number]; existed: boolean; moved: boolean };
    erase: boolean;
  } | null = null;
  /** Last pointer position over the map, for the X key. */
  let pointer: [number, number] | null = null;
  let plantStroke: PlantStroke | null = null;
  /** Painting or erasing area cells (design/areas.md); `value` is the area painted, `null` erases. */
  let areaStroke: {
    value: AreaId | null;
    /** Erasing with an area selected: only its cells. */
    only: AreaId | null;
    rect: boolean;
    cells: Map<string, AreaCell>;
    start: [number, number];
    last: [number, number];
  } | null = null;
  /** Painting or erasing the playable area (design/fog-barrier.md). */
  let playStroke: { value: boolean; rect: boolean; cells: Map<string, PlayCell>; start: [number, number]; last: [number, number] } | null = null;
  /** Moving an object (`grab`: pointer minus its position), turning or scaling a prop by its handles,
   * or dragging one of its light's radius rings. */
  let objectDrag: { layer: LayerId; orig: MapObject; part: "move" | "rotate" | "scale" | "bright" | "dim" | "radius"; grab: [number, number]; moved: boolean } | null = null;
  /** Moving a token and the `others` selected with it, or dragging a radius ring of what it carries. */
  let tokenDrag: { orig: Character; others: Character[]; part: "move" | RingPart; grab: [number, number]; moved: boolean } | null = null;
  /** Set after placing an object: the next object Rust adds gets selected. */
  let selectNextAdded = false;
  const objectIds = () => new Set(mirror.allObjects().map(({ object }) => object.id));
  let known = objectIds();
  const offObjects = mirror.subscribe({
    object: (id) => {
      if (id !== null && selectNextAdded && !known.has(id) && mirror.object(id)) {
        selectNextAdded = false;
        onSelectObject(id);
      }
      known = objectIds();
    },
  });

  /** Snap mode: an object's center so its image lines up with the grid (cell centers for odd sizes). */
  const snapped = (o: Pick<MapObject, "sprite" | "scale">, [x, y]: [number, number]): [number, number] => {
    if (!getBrush().snap) return [x, y];
    const size = view.objectSize({ ...(o as MapObject), rotation: 0 }) ?? [1, 1];
    const axis = (v: number, w: number) => (Math.max(1, Math.round(w * o.scale)) % 2 ? Math.floor(v) + 0.5 : Math.round(v));
    return [axis(x, size[0]), axis(y, size[1])];
  };

  const applyObject = (layer: LayerId, old: MapObject | null, next: MapObject | null) =>
    api.apply({ type: "EditObject", layer, index: 0, old, new: next }).catch((err) => {
      onStatus(String(err));
      if (old) mirror.setObject(layer, old.id, old);
      else if (next) mirror.setObject(layer, next.id, null);
    });

  /** The object's layer, if it can be edited (exists and isn't locked). */
  const editableLayer = (o: MapObject) => {
    const layer = mirror.objectLayer(o.id);
    // A bare point only writes about the map, so the lock doesn't hold it (design/prepare.md).
    return layer && (!layer.locked || barePoint(o)) ? layer.id : null;
  };

  const objectDown = (e: PointerEvent) => {
    const selected = getSelected();
    const sel = selected === null ? undefined : mirror.object(selected);
    const selLight = sel && lightOf(sel);
    const ring = e.button !== 0 || !sel ? null : (selLight && view.ringAt(e.offsetX, e.offsetY, selLight)) || (view.effectRingAt(e.offsetX, e.offsetY, sel) ? "radius" : null);
    // The selected prop's rotate and scale handles come first.
    const handle = sel && e.button === 0 ? view.handleAt(e.offsetX, e.offsetY, sel) : null;
    if (sel && handle) {
      const layer = editableLayer(sel);
      if (layer == null) return;
      const [wx, wy] = view.screenToWorld(e.offsetX, e.offsetY);
      objectDrag = { layer, orig: structuredClone(sel), part: handle.part, grab: [wx - sel.pos[0], wy - sel.pos[1]], moved: false };
      return;
    }
    const found = view.objectAt(e.offsetX, e.offsetY);
    const hit = found?.object;
    if (e.button === 2 || (hit && getBrush().erase && getBrush().shape !== "none")) {
      // Right button, or the eraser, removes the object under the pointer.
      const layer = hit && editableLayer(hit);
      if (!hit || layer == null) return;
      mirror.setObject(layer, hit.id, null);
      void applyObject(layer, hit, null);
      if (hit.id === selected) onSelectObject(null);
      return;
    }
    // Light icons win over the selected light's rings, which win over sprites under them.
    const useRing = ring && !found?.icon;
    const target = useRing ? sel : hit;
    if (!target) return onSelectObject(null);
    onSelectObject(target.id);
    const layer = editableLayer(target);
    const [wx, wy] = view.screenToWorld(e.offsetX, e.offsetY);
    const grab: [number, number] = [wx - target.pos[0], wy - target.pos[1]];
    if (layer != null) objectDrag = { layer, orig: structuredClone(target), part: useRing ? ring : "move", grab, moved: false };
  };

  const objectMove = (e: PointerEvent) => {
    if (!objectDrag) {
      const selected = getSelected();
      const sel = selected === null ? undefined : mirror.object(selected);
      const selLight = sel && lightOf(sel);
      const ring = sel && ((selLight && view.ringAt(e.offsetX, e.offsetY, selLight)) || view.effectRingAt(e.offsetX, e.offsetY, sel));
      const handle = sel && view.handleAt(e.offsetX, e.offsetY, sel);
      canvas.style.cursor = handle ? handle.cursor : ring ? "ew-resize" : view.objectAt(e.offsetX, e.offsetY) ? "move" : "";
      return;
    }
    const { layer, orig, part, grab } = objectDrag;
    const cur = mirror.object(orig.id);
    if (!cur) return;
    objectDrag.moved = true;
    const [x, y] = view.screenToWorld(e.offsetX, e.offsetY);
    if (part === "move") return mirror.setObject(layer, orig.id, { ...cur, pos: snapped(cur, [x - grab[0], y - grab[1]]) });
    if (part === "rotate") {
      // Turn by the pointer's angle change around the center: 15° steps, 90° in snap mode, free with Shift.
      const da = Math.atan2(y - orig.pos[1], x - orig.pos[0]) - Math.atan2(grab[1], grab[0]);
      const step = e.shiftKey ? 1 : getBrush().snap ? 90 : 15;
      const rotation = (((Math.round((orig.rotation + (da * 180) / Math.PI) / step) * step) % 360) + 360) % 360;
      canvas.style.cursor = "grabbing";
      return mirror.setObject(layer, orig.id, { ...cur, rotation });
    }
    if (part === "scale") {
      // Scale by the pointer's distance from the center against the grab: steps of 0.25, free with Shift.
      const ratio = Math.hypot(x - orig.pos[0], y - orig.pos[1]) / Math.max(1e-3, Math.hypot(grab[0], grab[1]));
      const raw = orig.scale * ratio;
      const scale = Math.min(8, Math.max(0.25, e.shiftKey ? Math.round(raw * 100) / 100 : Math.round(raw * 4) / 4));
      return mirror.setObject(layer, orig.id, { ...cur, scale });
    }
    const resized = dragRing(cur, part, [x, y], getBrush().snap);
    if (resized) mirror.setObject(layer, orig.id, { ...cur, ...resized });
  };

  const objectUp = () => {
    const drag = objectDrag;
    objectDrag = null;
    if (!drag?.moved) return;
    const cur = mirror.object(drag.orig.id);
    if (cur) void applyObject(drag.layer, drag.orig, cur);
  };

  // Tokens (design/tokens.md).
  const selectedToken = () => {
    const ids = getTokens()?.selected ?? [];
    const c = ids.length === 1 ? mirror.character(ids[0]) : undefined;
    return c?.at ? c : undefined;
  };
  /** The radius ring of what the selected token carries under the pointer. */
  const tokenRing = (e: PointerEvent): { token: Character; part: RingPart } | null => {
    const token = selectedToken();
    if (!token || token.hidden) return null;
    const o = tokenObject(token);
    const light = lightOf(o);
    const part = (light && view.ringAt(e.offsetX, e.offsetY, light)) || (view.effectRingAt(e.offsetX, e.offsetY, o) ? "radius" : null);
    return part && { token, part };
  };

  /** Presses a token or one of its rings; false if there is none, or a handle of the selected prop is in the way. */
  const tokenDown = (e: PointerEvent) => {
    const tokens = getTokens();
    if (!tokens) return false;
    const id = getSelected();
    const prop = id === null ? undefined : mirror.object(id);
    if (prop && view.handleAt(e.offsetX, e.offsetY, prop)) return false;
    const hit = view.tokenAt(e.offsetX, e.offsetY);
    const ring = hit ? null : tokenRing(e);
    const token = hit ?? ring?.token;
    if (!token?.at) return false;
    const [x, y] = view.screenToWorld(e.offsetX, e.offsetY);
    const there = tokens.selected.includes(token.id);
    const add = !!tokens.several && e.shiftKey;
    // One of several that are selected takes them along; without a drag the click picks it alone (tokenUp).
    if (hit && (add || !there)) tokens.onSelect(hit.id, add);
    if (hit && add && there) return true;
    const group = hit && (add || there) ? tokens.selected : [];
    const others = group.flatMap((id) => (id === token.id ? [] : (mirror.character(id) ?? []))).filter((c) => c.at);
    tokenDrag = { orig: token, others, part: ring?.part ?? "move", grab: [x - token.at[0], y - token.at[1]], moved: false };
    return true;
  };

  /** Follows a drag, or shows what a press would do; false if there is no token here. */
  const tokenMove = (e: PointerEvent) => {
    const tokens = getTokens();
    if (!tokens) return false;
    if (!tokenDrag) {
      const hit = view.tokenAt(e.offsetX, e.offsetY);
      if (!hit && !tokenRing(e)) return false;
      canvas.style.cursor = hit ? "move" : "ew-resize";
      return true;
    }
    const { orig, others, part, grab } = tokenDrag;
    const cur = mirror.character(orig.id);
    if (!cur?.at) return true;
    const [x, y] = view.screenToWorld(e.offsetX, e.offsetY);
    if (part === "move") {
      const to: [number, number] = [x - grab[0], y - grab[1]];
      const at = tokens.snap ? snapToken(cur.size, to) : to;
      // Snapped, it stays until the pointer reaches another cell: a click must not move it.
      if (!tokenDrag.moved && Math.hypot(to[0] - orig.at![0], to[1] - orig.at![1]) < 0.12) return true;
      tokenDrag.moved = true;
      mirror.setCharacter(orig.id, { ...cur, at });
      for (const o of others) {
        const now = mirror.character(o.id);
        const to: [number, number] = [o.at![0] + at[0] - orig.at![0], o.at![1] + at[1] - orig.at![1]];
        if (now) mirror.setCharacter(o.id, { ...now, at: tokens.snap ? snapToken(o.size, to) : to });
      }
      return true;
    }
    const resized = dragRing(tokenObject(cur), part, [x, y], tokens.snap);
    tokenDrag.moved = true;
    if (resized) mirror.setCharacter(orig.id, { ...cur, ...resized });
    return true;
  };

  const tokenUp = (e: PointerEvent) => {
    const { orig, others, part, moved } = tokenDrag!;
    tokenDrag = null;
    if (!moved) return others.length && !e.shiftKey && part === "move" ? getTokens()?.onSelect(orig.id, false) : undefined;
    const edits = [orig, ...others].flatMap((old) => {
      const now = mirror.character(old.id);
      return now ? [{ old, new: now }] : [];
    });
    void mirror.saveCharacters(edits).catch((err) => onStatus(String(err)));
  };

  /** Where a token dropped at a window point would stand, or null outside the map. */
  const tokenSpot = (clientX: number, clientY: number, c: Character | undefined): [number, number] | null => {
    const p = canvasPoint(clientX, clientY);
    if (!p || !c) return null;
    const at = view.screenToWorld(...p);
    return getTokens()?.snap ? snapToken(c.size, at) : at;
  };

  /** A character dragged in from the list: previews it under the pointer (null ends it). */
  const tokenHover = (clientX: number, clientY: number, id: CharacterId | null) => {
    const c = id === null ? undefined : mirror.character(id);
    const at = tokenSpot(clientX, clientY, c);
    view.setTokenGhost(c && at ? { ...c, at } : null);
  };

  const tokenDrop = (clientX: number, clientY: number, id: CharacterId) => {
    view.setTokenGhost(null);
    const at = tokenSpot(clientX, clientY, mirror.character(id));
    return at ? editCharacter(mirror, id, { at }) : undefined;
  };

  /** Canvas point for a window point, or null when it is outside the canvas. */
  const canvasPoint = (clientX: number, clientY: number): [number, number] | null => {
    const r = canvas.getBoundingClientRect();
    const [x, y] = [clientX - r.left, clientY - r.top];
    return x >= 0 && y >= 0 && x < r.width && y < r.height ? [x, y] : null;
  };

  /** The prop a point of interest dragged to a canvas point would describe, if any. */
  const describedBy = (p: [number, number]) => {
    const hit = view.objectAt(...p)?.object;
    return hit && !barePoint(hit) ? hit : undefined;
  };

  /** Drops a new point of interest: on an object it describes it, else it marks the spot (design/prepare.md). */
  const dropPoint = (p: [number, number], draft: ObjectDraft) => {
    const hit = describedBy(p);
    if (hit?.point) return Promise.resolve(onSelectObject(hit.id));
    if (hit) return api.apply({ type: "EditObject", layer: mirror.objectLayer(hit.id)!.id, index: 0, old: hit, new: { ...hit, point: draft.point } }).then(() => onSelectObject(hit.id));
    const top = mirror.layers[mirror.layers.length - 1];
    return addObject(top, { ...draft, id: 0, pos: view.screenToWorld(...p) });
  };

  /** Adds an object on top of a layer and selects it. */
  const addObject = (layer: LayerMirror, object: MapObject) => {
    selectNextAdded = true;
    return api.apply({ type: "EditObject", layer: layer.id, index: layer.objects.length, old: null, new: object }).catch((err) => {
      selectNextAdded = false; // nothing was added (e.g. a locked layer)
      throw err;
    });
  };

  /** An object dragged in from a tab: preview it under the pointer (null hides it). */
  const placeHover = (clientX: number, clientY: number, draft: ObjectDraft | null) => {
    const p = draft && canvasPoint(clientX, clientY);
    if (!draft || barePoint(draft)) {
      const on = p && describedBy(p);
      view.setPointGhost(p ? { ...(on || { ...draft!, id: -1, pos: view.screenToWorld(...p) }), point: draft!.point } : null);
      if (draft) return;
    }
    view.setGhost(p ? { ...draft!, id: -1, pos: snapped(draft!, view.screenToWorld(...p)) } : null);
  };

  /** Drops an object dragged in from a tab on top of the active layer, if released over the map. */
  const placeDrop = (clientX: number, clientY: number, draft: ObjectDraft) => {
    view.setGhost(null);
    view.setPointGhost(null);
    const p = canvasPoint(clientX, clientY);
    if (!p) return;
    if (barePoint(draft)) return dropPoint(p, draft);
    const layer = mirror.layer(getBrush().layer);
    if (!layer) return;
    return addObject(layer, { ...draft, id: 0, pos: snapped(draft, view.screenToWorld(...p)) });
  };

  const vertexAt = (e: PointerEvent): [number, number] => {
    const [x, y] = view.screenToWorld(e.offsetX, e.offsetY);
    return [Math.round(x), Math.round(y)];
  };
  const cornerAt = (px: number, py: number): EdgeCoord => ({ cell: [Math.round(px), Math.round(py)], side: "Corner" });

  const updateCursor = () => {
    const brush = getBrush();
    const locked =
      brush.target === "areas"
        ? !brush.erase && brush.area === null && brush.shape !== "fill" && brush.shape !== "pick"
        : brush.target !== "barrier" && mirror.layer(brush.layer)?.locked;
    canvas.style.cursor = panning ? "grabbing" : spaceHeld ? "grab" : brush.shape === "pick" ? PICK_CURSOR : locked ? "not-allowed" : "";
  };

  /** The active layer's terrain if the cell has one, else the topmost visible layer's. */
  const pickAt = (x: number, y: number) => {
    const active = mirror.layer(getBrush().layer);
    const layers = [active, ...[...mirror.layers].reverse().filter((l) => l.visible)];
    for (const l of layers) {
      const t = l && mirror.get(l, x, y);
      if (t != null) return onPick(l!.id, t);
    }
  };

  /** The active layer's edge wall nearest the point if there is one, else the topmost visible layer's. */
  const pickWallAt = (px: number, py: number) => {
    const edge = nearestEdge(px, py);
    const corner = cornerAt(px, py);
    const active = mirror.layer(getBrush().layer);
    const layers = [active, ...[...mirror.layers].reverse().filter((l) => l.visible)];
    for (const l of layers) {
      const w = l && (mirror.getWall(l, edge) ?? mirror.getWall(l, corner));
      if (w) return onPickWall(l!.id, w);
    }
  };

  /** The active layer's door or window at the point if there is one, else the topmost visible layer's. */
  const pickOpeningAt = (at: [number, number]) => {
    const active = mirror.layer(getBrush().layer);
    for (const l of [active, ...[...mirror.layers].reverse().filter((l) => l.visible)]) {
      const hit = l && openingUnder(l, at);
      if (hit) return onPickOpening(l!.id, hit.wall.opening.ty);
    }
  };

  /** The active layer's plant at the point if there is one, else the topmost visible layer's. */
  const pickPlantAt = (x: number, y: number) => {
    const active = mirror.layer(getBrush().layer);
    for (const l of [active, ...[...mirror.layers].reverse().filter((l) => l.visible)]) {
      const plant = l && plantAt(mirror, l, [x, y], view.treeRooms(l));
      if (plant) return onPickPlant(l!.id, plant);
    }
  };

  const commitPlants = () => {
    const { edits } = plantStroke!;
    plantStroke = null;
    const cmd = edits.command();
    if (!cmd) return;
    api.apply(cmd).catch((err) => {
      onStatus(String(err));
      edits.restore();
    });
  };

  // Optimistic, like `paint`.
  const paintEdge = (edge: EdgeCoord, wall: EdgeWall | null, s: { layer: LayerId; edges: Map<string, EdgeChange> } = wallStroke!) => {
    const key = edgeKey(edge);
    // Painting over a wall changes its look and keeps its door or window.
    if (wall && s === wallStroke) wall = { ...wall, opening: mirror.getWall(s.layer, edge)?.opening };
    const change = s.edges.get(key);
    if (change) change.new = wall;
    else s.edges.set(key, { edge, old: mirror.getWall(s.layer, edge), new: wall });
    mirror.setWall(s.layer, edge, wall);
  };

  const commitWalls = (s: { layer: LayerId; edges: Map<string, EdgeChange> } | null = wallStroke ?? wallErase) => {
    wallStroke = wallErase = openingStroke = null;
    if (!s || s.edges.size === 0) return;
    const { layer, edges } = s;
    const list = [...edges.values()];
    api.apply({ type: "PaintEdges", layer, edges: list }).catch((err) => {
      console.error("walls rejected:", err);
      for (const c of list) mirror.setWall(layer, c.edge, c.old);
    });
  };

  /** The active layer's wall piece under a world position, for the context eraser. */
  const wallUnder = (layer: LayerId, [px, py]: [number, number]) => wallAt((e) => mirror.getWall(layer, e), px, py);
  /** Freehand erase in tiles or walls mode: over a wall it erases only walls. */
  const erasesWalls = (b: Brush) => (b.target === "tiles" || b.target === "walls") && b.erase && (b.shape === "free" || b.shape === "rect" || b.shape === "fill");
  /** Wall pieces on the cells of the rectangle from `a` to `b`: what a rectangle erase over walls removes. */
  const wallsInRect = (layer: LayerId, a: [number, number], b: [number, number]) => {
    const found = new Map<string, EdgeCoord>();
    for (let y = Math.min(a[1], b[1]); y <= Math.max(a[1], b[1]); y++)
      for (let x = Math.min(a[0], b[0]); x <= Math.max(a[0], b[0]); x++)
        for (const piece of cellPieces(x, y)) if (mirror.getWall(layer, piece)) found.set(edgeKey(piece), piece);
    return [...found.values()];
  };

  // Optimistic, like `paint`.
  const paintArea = (x: number, y: number) => {
    const s = areaStroke!;
    const key = `${x},${y}`;
    // With an area selected, erasing leaves other areas' cells alone.
    if (s.value === null && s.only !== null && mirror.areaAt(x, y) !== s.only) return;
    const cell = s.cells.get(key);
    if (cell) cell.new = s.value;
    else s.cells.set(key, { pos: [x, y], old: mirror.areaAt(x, y), new: s.value });
    mirror.setAreaAt(x, y, s.value);
  };

  const commitAreas = () => {
    if (!areaStroke) return;
    const cells = [...areaStroke.cells.values()];
    areaStroke = null;
    if (!cells.length) return;
    api.apply({ type: "PaintAreas", cells }).catch((err) => {
      onStatus(String(err));
      for (const c of cells) mirror.setAreaAt(c.pos[0], c.pos[1], c.old);
    });
  };

  // Optimistic, like `paint`.
  const paintPlay = (x: number, y: number) => {
    const s = playStroke!;
    const key = `${x},${y}`;
    if (!s.cells.has(key)) s.cells.set(key, { pos: [x, y], old: mirror.playable(x, y), new: s.value });
    mirror.setPlayable(x, y, s.value);
  };

  const commitPlay = () => {
    const cells = [...playStroke!.cells.values()];
    playStroke = null;
    api.apply({ type: "PaintPlayArea", cells }).catch((err) => {
      onStatus(String(err));
      for (const c of cells) mirror.setPlayable(c.pos[0], c.pos[1], c.old);
    });
  };

  // Doors and windows (design/openings.md).
  const openingUnder = (layer: LayerMirror, at: [number, number]) =>
    openingAt((e) => mirror.getWall(layer, e), (ty) => layer.opening_types.find((t) => t.id === ty)?.motion, at);

  /** The topmost door (not a window) under a position on a visible layer, which the lock holds unless `locked`. */
  const doorUnder = (at: [number, number], locked = playing()) => {
    for (const layer of [...mirror.layers].reverse()) {
      if (!layer.visible || (layer.locked && !locked)) continue;
      const hit = openingUnder(layer, at);
      const motion = hit && mirror.openingType(layer, hit.wall)?.motion;
      if (hit && motion && motion !== "fixed") return { layer, hit, motion };
    }
    return null;
  };

  const setOpening = ({ edge, wall }: OpeningHit, opening: Opening | undefined) => paintEdge(edge, { ty: wall.ty, opening }, openingStroke!);

  /** Without a tool, the left button opens and drags doors too. */
  const doorDown = (at: [number, number]) => {
    const found = doorUnder(at);
    if (!found) return false;
    openingStroke = { layer: found.layer.id, edges: new Map(), last: at, erase: false, door: { hit: found.hit, motion: found.motion, at, existed: true, moved: false } };
    return true;
  };

  /** What pressing here in openings mode would act on: a door or window already there, else the wall for a new one. */
  const openingTarget = (layer: LayerMirror, at: [number, number], type: OpeningType | undefined): { hit: OpeningHit; existed: boolean } | null => {
    const hit = openingUnder(layer, at);
    if (hit && type && hit.wall.opening.ty !== type.id) {
      // Another type takes its place and hangs the same way.
      const { hinge_end, outward } = newOpening(hit.edge, type, at);
      const old = hit.wall.opening;
      const keeps = mirror.openingType(layer, hit.wall)?.motion === type.motion;
      const opening = keeps ? { ...old, ty: type.id } : { ty: type.id, hinge_end, outward, open: 0 };
      return { hit: { edge: hit.edge, wall: { ...hit.wall, opening } }, existed: false };
    }
    if (hit) return { hit, existed: true };
    const edge = type && wallEdgeAt((e) => mirror.getWall(layer, e), at);
    return edge ? { hit: { edge, wall: { ty: mirror.getWall(layer, edge)!.ty, opening: newOpening(edge, type, at) } }, existed: false } : null;
  };

  const brushOpening = (layer: LayerMirror) => layer.opening_types.find((t) => t.id === getBrush().opening);

  const openingDown = (e: PointerEvent, layer: LayerMirror) => {
    const at = view.screenToWorld(e.offsetX, e.offsetY);
    if (e.button === 2 || getBrush().erase) {
      openingStroke = { layer: layer.id, edges: new Map(), last: at, erase: true };
      const hit = openingUnder(layer, at);
      if (hit) setOpening(hit, undefined);
      return view.setHoverEdges([]);
    }
    const type = brushOpening(layer);
    const target = openingTarget(layer, at, type);
    if (!target || !type) return onStatus("Doors and windows go in a wall: draw one on this layer first (W)");
    onStatus("");
    openingStroke = { layer: layer.id, edges: new Map(), last: at, erase: false };
    if (type.motion !== "fixed") openingStroke.door = { ...target, motion: type.motion, at, moved: false };
    if (!target.existed) setOpening(target.hit, target.hit.wall.opening);
  };

  const openingMove = (e: PointerEvent) => {
    const at = view.screenToWorld(e.offsetX, e.offsetY);
    const s = openingStroke;
    if (!s) {
      const layer = mirror.layer(getBrush().layer);
      if (!layer || layer.locked) return view.setHover(null);
      const type = getBrush().erase ? undefined : brushOpening(layer);
      const hit = getBrush().erase ? openingUnder(layer, at) : openingTarget(layer, at, type)?.hit;
      const motion = getBrush().erase ? "fixed" : type?.motion;
      return hit && motion ? view.setHoverOpening(hit.edge, hit.wall.opening, motion) : view.setHover(null);
    }
    const layer = mirror.layer(s.layer);
    if (!layer) return;
    if (s.door) {
      const { hit, motion, at: from } = s.door;
      if (!s.door.moved && Math.hypot(at[0] - from[0], at[1] - from[1]) < 0.12) return;
      s.door.moved = true;
      const opening = dragOpening(hit.edge, hit.wall.opening, motion, from, at);
      setOpening(hit, opening);
      return view.setHoverOpening(hit.edge, opening, motion);
    }
    for (const p of samplePath(s.last, at)) {
      if (s.erase) {
        const hit = openingUnder(layer, p);
        if (hit) setOpening(hit, undefined);
        continue;
      }
      const type = brushOpening(layer);
      // Along the wall only: cutting across a cell doesn't reach for its other walls.
      const edge = type && wallAt((e) => (e.side === "Corner" ? null : mirror.getWall(layer, e)), p[0], p[1]);
      const wall = edge && mirror.getWall(layer, edge);
      if (type && edge && wall && wall.opening?.ty !== type.id) paintEdge(edge, { ty: wall.ty, opening: newOpening(edge, type, p) }, s);
    }
    s.last = at;
    view.setHoverEdges([]);
  };

  const openingUp = () => {
    const s = openingStroke!;
    // A click on a door that was already there opens it, or shuts it from any angle.
    if (s.door?.existed && !s.door.moved) {
      const o = s.door.hit.wall.opening;
      setOpening(s.door.hit, { ...o, open: o.open ? 0 : MAX_OPEN });
    }
    view.setHover(null);
    commitWalls(s);
  };

  /** X: moves the hinges of the door under the pointer to its other end; a sliding one slides the other way. */
  const flipHinges = () => {
    const b = getBrush();
    if (!pointer || openingStroke || (b.target !== "openings" && b.shape !== "none")) return;
    const found = doorUnder(pointer, false);
    if (!found || found.motion === "double") return;
    const { edge, wall } = found.hit;
    openingStroke = { layer: found.layer.id, edges: new Map(), last: pointer, erase: false };
    setOpening(found.hit, { ...wall.opening, hinge_end: !wall.opening.hinge_end });
    commitWalls(openingStroke);
    view.setHoverOpening(edge, { ...wall.opening, hinge_end: !wall.opening.hinge_end }, found.motion);
  };

  const areaDown = (e: PointerEvent, tile: [number, number]) => {
    const brush = getBrush();
    const erase = e.button === 2 || brush.erase;
    if (brush.shape === "fill" && !erase) {
      // Detection runs in Rust, which knows the walls of every layer.
      api.detectArea(tile, brush.area).then(onDetectArea, (err) => onStatus(String(err)));
      return;
    }
    if (!erase && brush.area === null) return onStatus("Select an area to paint, or use the bucket to detect a room");
    areaStroke = { value: erase ? null : brush.area, only: brush.area, rect: brush.shape === "rect", cells: new Map(), start: tile, last: tile };
    if (brush.shape === "fill") {
      for (const [x, y] of floodArea(mirror, tile, view.visibleCells())) paintArea(x, y);
      return commitAreas();
    }
    if (brush.shape === "free") paintArea(...tile);
  };

  // Optimistic: paint the mirror now, remember the first old value per cell for rollback.
  const paint = (x: number, y: number) => {
    const s = stroke!;
    const key = `${x},${y}`;
    const cell = s.cells.get(key);
    if (cell) cell.new = s.terrain;
    else s.cells.set(key, { pos: [x, y], old: mirror.get(s.layer, x, y), new: s.terrain });
    mirror.set(s.layer, x, y, s.terrain);
    // Erasing a cell also removes the grass, tree, props and lights on it; walls, singles and bare points of interest stay.
    if (s.terrain === null) {
      s.plants.clearTile(x, y);
      const objects = mirror.layer(s.layer)?.objects ?? [];
      for (const o of objects.filter((o) => !barePoint(o) && Math.floor(o.pos[0]) === x && Math.floor(o.pos[1]) === y)) {
        s.objects.set(o.id, { object: o, index: objects.indexOf(o) });
        mirror.setObject(s.layer, o.id, null);
        if (o.id === getSelected()) onSelectObject(null);
      }
    }
  };

  const commit = () => {
    if (!stroke) return;
    const { layer, cells, objects, plants } = stroke;
    stroke = null;
    const list = [...cells.values()];
    const parts: Command[] = [];
    if (list.length) parts.push({ type: "PaintCells", layer, cells: list });
    const cleared = plants.command();
    if (cleared) parts.push(cleared);
    for (const { object } of objects.values()) parts.push({ type: "EditObject", layer, index: 0, old: object, new: null });
    if (!parts.length) return;
    // Tiles, grass, trees and props erased together are one undo step.
    api.apply(parts.length === 1 ? parts[0] : { type: "Batch", commands: parts }).catch((err) => {
      console.error("paint rejected:", err);
      for (const c of list) mirror.set(layer, c.pos[0], c.pos[1], c.old);
      plants.restore();
      // Back in their old places: later removals had lower indices shifted, so restore in reverse.
      for (const { object, index } of [...objects.values()].reverse()) mirror.setObject(layer, object.id, object, index);
    });
  };

  const onDown = (e: PointerEvent) => {
    canvas.setPointerCapture(e.pointerId);
    if (e.button === 1 || (e.button === 0 && spaceHeld)) {
      panning = true;
      return updateCursor();
    }
    if (e.button !== 0 && e.button !== 2) return;
    const brush = getBrush();
    const tile = view.screenToTile(e.offsetX, e.offsetY);
    // Alt is checked on the event too, in case its keydown went elsewhere (another window).
    if (brush.shape === "pick" || e.altKey) {
      if (e.button === 0 && brush.target === "areas") {
        const area = mirror.areaAt(...tile);
        if (area !== null) onPickArea(area);
      } else if (e.button === 0 && brush.target === "walls") pickWallAt(...view.screenToWorld(e.offsetX, e.offsetY));
      else if (e.button === 0 && brush.target === "openings") pickOpeningAt(view.screenToWorld(e.offsetX, e.offsetY));
      else if (e.button === 0 && brush.target === "plants") pickPlantAt(...view.screenToWorld(e.offsetX, e.offsetY));
      else if (e.button === 0) pickAt(...tile);
      return;
    }
    // No tool: the left button selects and drags props and lights, the right button does nothing.
    // Doors open and shut without a tool too, where no object is in the way.
    if (brush.shape === "none") {
      if (e.button !== 0) return;
      if (tokenDown(e)) return;
      if (!view.objectAt(e.offsetX, e.offsetY) && doorDown(view.screenToWorld(e.offsetX, e.offsetY))) return playing() ? undefined : onSelectObject(null);
      return objectDown(e);
    }
    // Any object can be selected; editing checks the object's own layer.
    if (brush.target === "props" || brush.target === "lights" || brush.target === "effects") return objectDown(e);
    // Areas belong to the map too.
    if (brush.target === "areas") return areaDown(e, tile);
    if (brush.target === "barrier") {
      playStroke = { value: e.button === 0 && !brush.erase, rect: brush.shape === "rect", cells: new Map(), start: tile, last: tile };
      if (!playStroke.rect) paintPlay(...tile);
      return;
    }
    const layer = mirror.layer(brush.layer);
    if (!layer || layer.locked) return;
    if (brush.target === "openings") return openingDown(e, layer);
    if (brush.target === "plants") {
      plantStroke = new PlantStroke(mirror, layer, brush.plants, e.button === 2 || brush.erase, view.treeRooms(layer));
      return plantStroke.moveTo(view.screenToWorld(e.offsetX, e.offsetY));
    }
    if (brush.target === "walls" && e.button === 0 && brush.wall) {
      const v = vertexAt(e);
      const wall = brush.wall;
      const at = view.screenToWorld(e.offsetX, e.offsetY);
      wallStroke = { layer: layer.id, wall, rect: brush.shape === "rect", edges: new Map(), at, start: v, last: v, moved: false };
      return;
    }
    const terrain = e.button === 2 ? null : brush.terrain;
    // An erase that starts on a wall or single erases only walls: freehand for the whole drag,
    // a rectangle the walls on its cells, the bucket the whole connected wall.
    if (terrain === null) {
      const at = view.screenToWorld(e.offsetX, e.offsetY);
      const hit = wallUnder(layer.id, at);
      if (hit) {
        wallErase = { layer: layer.id, edges: new Map(), last: at };
        if (brush.shape === "rect") {
          wallErase.rect = wallErase.last = tile;
          return view.setHoverEdges(wallsInRect(layer.id, tile, tile));
        }
        const pieces = brush.shape === "fill" ? connectedWalls((p) => mirror.getWall(layer.id, p), hit, view.visibleCells()) : [hit];
        for (const p of pieces) paintEdge(p, null, wallErase);
        view.setHoverEdges([]);
        if (brush.shape === "fill") commitWalls();
        return;
      }
    }
    stroke = { layer: layer.id, terrain, shape: brush.shape, cells: new Map(), objects: new Map(), plants: new PlantEdits(mirror, layer.id), start: tile, last: tile };
    if (brush.shape === "free") paint(...tile);
    if (brush.shape === "fill") {
      for (const [x, y] of flood(mirror, layer, tile, view.visibleCells())) paint(x, y);
      commit();
    }
  };

  const onMove = (e: PointerEvent) => {
    const tile = view.screenToTile(e.offsetX, e.offsetY);
    view.setPointerTile(tile);
    const b = getBrush();
    pointer = view.screenToWorld(e.offsetX, e.offsetY);
    if (openingStroke || (b.target === "openings" && b.shape !== "none" && b.shape !== "pick" && !e.altKey)) {
      updateCursor();
      if (panning) return view.panBy(e.movementX, e.movementY);
      return openingMove(e);
    }
    if (b.shape === "none" && !e.altKey) {
      view.setHover(null);
      if (panning) return view.panBy(e.movementX, e.movementY);
      if (spaceHeld && !tokenDrag) return;
      if (!objectDrag && tokenMove(e)) return;
      objectMove(e);
      const door = canvas.style.cursor === "" && doorUnder(pointer);
      if (door) {
        canvas.style.cursor = "pointer";
        view.setHoverOpening(door.hit.edge, door.hit.wall.opening, door.motion);
      }
      return;
    }
    if ((b.target === "props" || b.target === "lights" || b.target === "effects") && !stroke && !panning && !spaceHeld && b.shape !== "pick" && !e.altKey) {
      view.setHover(null);
      return objectMove(e);
    }
    if (plantStroke || (b.target === "plants" && !stroke && b.shape !== "pick" && !e.altKey)) {
      updateCursor();
      if (panning) return view.panBy(e.movementX, e.movementY);
      const at = view.screenToWorld(e.offsetX, e.offsetY);
      view.setHoverBrush(at, (plantStroke ?? b.plants).size);
      plantStroke?.moveTo(at);
      return;
    }
    if (getBrush().target === "walls" && getBrush().wall && getBrush().shape !== "pick" && !e.altKey && !stroke && !wallErase) {
      updateCursor();
      if (panning) return view.panBy(e.movementX, e.movementY);
      const v = vertexAt(e);
      const s = wallStroke;
      const at = view.screenToWorld(e.offsetX, e.offsetY);
      if (!s) return view.setHoverEdges([cornerAt(...at)]);
      if (v[0] === s.last[0] && v[1] === s.last[1]) return;
      s.moved = true;
      if (s.rect) {
        s.last = v;
        return view.setHoverEdges(rectOutline(s.start, v));
      }
      for (const edge of vertexPath(s.last, v)) paintEdge(edge, s.wall);
      s.last = v;
      return view.setHoverEdges([]);
    }
    const rectStart = stroke?.shape === "rect" ? stroke.start : areaStroke?.rect ? areaStroke.start : playStroke?.rect ? playStroke.start : tile;
    view.setHover(rectStart, tile);
    updateCursor();
    if (panning) return view.panBy(e.movementX, e.movementY);
    if (wallErase || (!stroke && erasesWalls(b) && b.shape !== "pick" && !e.altKey)) {
      // Outline the wall the eraser would take; during a wall erase, never the cell.
      const at = view.screenToWorld(e.offsetX, e.offsetY);
      const layer = wallErase?.layer ?? b.layer;
      if (wallErase?.rect) {
        wallErase.last = tile;
        return view.setHoverEdges(wallsInRect(layer, wallErase.rect, tile));
      }
      if (wallErase) {
        for (const p of samplePath(wallErase.last, at)) {
          const hit = wallUnder(layer, p);
          if (hit) paintEdge(hit, null, wallErase);
        }
        wallErase.last = at;
      }
      const hover = wallUnder(layer, at);
      // The bucket previews the whole connected wall it would take.
      if (hover && !wallErase && b.shape === "fill")
        view.setHoverEdges(connectedWalls((p) => mirror.getWall(layer, p), hover, view.visibleCells()));
      else if (hover) view.setHoverEdges([hover]);
      else if (wallErase) view.setHover(null);
      if (wallErase) return;
    }
    if (areaStroke) {
      if (!areaStroke.rect) for (const [x, y] of line(areaStroke.last, tile)) paintArea(x, y);
      areaStroke.last = tile;
      return;
    }
    if (playStroke) {
      if (!playStroke.rect) for (const [x, y] of line(playStroke.last, tile)) paintPlay(x, y);
      playStroke.last = tile;
      return;
    }
    if (!stroke) return;
    if (stroke.shape === "rect") return void (stroke.last = tile);
    for (const [x, y] of line(stroke.last, tile)) paint(x, y);
    stroke.last = tile;
  };

  const onUp = (e: PointerEvent) => {
    if (panning) {
      panning = false;
      updateCursor();
    }
    if (wallErase) {
      const s = wallErase;
      if (s.rect) for (const p of wallsInRect(s.layer, s.rect, s.last as [number, number])) paintEdge(p, null, s);
      view.setHoverEdges([]);
      return commitWalls();
    }
    if (openingStroke) return openingUp();
    if (tokenDrag) return tokenUp(e);
    if (objectDrag) return objectUp();
    if (plantStroke) return commitPlants();
    if (areaStroke) {
      const { start: a, last: b, rect } = areaStroke;
      if (rect) {
        for (let y = Math.min(a[1], b[1]); y <= Math.max(a[1], b[1]); y++)
          for (let x = Math.min(a[0], b[0]); x <= Math.max(a[0], b[0]); x++) paintArea(x, y);
        view.setHover(b);
      }
      return commitAreas();
    }
    if (playStroke) {
      const { start: a, last: b, rect } = playStroke;
      if (rect) {
        for (let y = Math.min(a[1], b[1]); y <= Math.max(a[1], b[1]); y++)
          for (let x = Math.min(a[0], b[0]); x <= Math.max(a[0], b[0]); x++) paintPlay(x, y);
        view.setHover(b);
      }
      return commitPlay();
    }
    if (wallStroke) {
      const s = wallStroke;
      if (s.rect && s.moved) for (const edge of rectOutline(s.start, s.last)) paintEdge(edge, s.wall);
      else if (!s.moved) paintEdge(cornerAt(...s.at), s.wall);
      view.setHoverEdges([]);
      return commitWalls();
    }
    if (stroke?.shape === "rect") {
      const { start: a, last: b } = stroke;
      for (let y = Math.min(a[1], b[1]); y <= Math.max(a[1], b[1]); y++)
        for (let x = Math.min(a[0], b[0]); x <= Math.max(a[0], b[0]); x++) paint(x, y);
      view.setHover(b);
    }
    commit();
  };

  const onWheel = (e: WheelEvent) => {
    e.preventDefault();
    view.zoomAt(e.offsetX, e.offsetY, Math.exp(-e.deltaY * 0.0015));
  };

  const onKey = (e: KeyboardEvent) => {
    // Alt alone would focus the window menu on Windows; here it holds the picker (see App).
    if (e.key === "Alt") e.preventDefault();
    if (e.type === "keydown" && e.key.toLowerCase() === "x" && !e.repeat && !e.ctrlKey && !e.shiftKey && !isTyping(e.target)) flipHinges();
    if (e.code === "Space" && !isTyping(e.target)) {
      spaceHeld = e.type === "keydown";
      updateCursor();
    }
  };

  const listeners: [EventTarget, string, EventListener][] = [
    [canvas, "pointerdown", onDown as EventListener],
    [canvas, "pointermove", onMove as EventListener],
    [canvas, "pointerup", onUp as EventListener],
    [
      canvas,
      "pointerleave",
      () => {
        pointer = null;
        view.setHover(null);
        view.setPointerTile(null);
      },
    ],
    [canvas, "contextmenu", (e) => e.preventDefault()],
    [canvas, "wheel", onWheel as EventListener],
    [window, "keydown", onKey as EventListener],
    [window, "keyup", onKey as EventListener],
  ];
  for (const [t, name, fn] of listeners) t.addEventListener(name, fn, { passive: false });
  return {
    updateCursor,
    placeHover,
    placeDrop,
    tokenHover,
    tokenDrop,
    detach: () => {
      offObjects();
      for (const [t, name, fn] of listeners) t.removeEventListener(name, fn);
    },
  };
}

/** Cells 4-connected to `start` that share its terrain. The plane is infinite, so `bounds` (the view) limits it. */
function flood(
  mirror: MapMirror,
  layer: LayerMirror,
  [sx, sy]: [number, number],
  b: { x0: number; y0: number; x1: number; y1: number },
) {
  const target = mirror.get(layer, sx, sy);
  const seen = new Set<string>();
  const cells: [number, number][] = [];
  const stack: [number, number][] = [[sx, sy]];
  while (stack.length) {
    const [x, y] = stack.pop()!;
    const key = `${x},${y}`;
    if (x < b.x0 || x > b.x1 || y < b.y0 || y > b.y1 || seen.has(key) || mirror.get(layer, x, y) !== target) continue;
    seen.add(key);
    cells.push([x, y]);
    stack.push([x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]);
  }
  return cells;
}

/** Cells 4-connected to `start` in the same area (none if it has no area), within `bounds` (the view). */
function floodArea(mirror: MapMirror, [sx, sy]: [number, number], b: { x0: number; y0: number; x1: number; y1: number }) {
  const target = mirror.areaAt(sx, sy);
  if (target === null) return [];
  const seen = new Set<string>();
  const cells: [number, number][] = [];
  const stack: [number, number][] = [[sx, sy]];
  while (stack.length) {
    const [x, y] = stack.pop()!;
    const key = `${x},${y}`;
    if (x < b.x0 || x > b.x1 || y < b.y0 || y > b.y1 || seen.has(key) || mirror.areaAt(x, y) !== target) continue;
    seen.add(key);
    cells.push([x, y]);
    stack.push([x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]);
  }
  return cells;
}

/** Tiles from `a` (exclusive) to `b` (inclusive), so fast strokes leave no gaps. */
function* line([x0, y0]: [number, number], [x1, y1]: [number, number]) {
  const dx = Math.abs(x1 - x0);
  const dy = -Math.abs(y1 - y0);
  const sx = x0 < x1 ? 1 : -1;
  const sy = y0 < y1 ? 1 : -1;
  let err = dx + dy;
  while (x0 !== x1 || y0 !== y1) {
    const e2 = 2 * err;
    if (e2 >= dy) {
      err += dy;
      x0 += sx;
    }
    if (e2 <= dx) {
      err += dx;
      y0 += sy;
    }
    yield [x0, y0] as [number, number];
  }
}
