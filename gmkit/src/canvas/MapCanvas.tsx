import { useEffect, useRef } from "react";
import { Application } from "pixi.js";
import { MapView } from "./MapView";
import { api } from "../map/api";
import type { LayerMirror, MapMirror } from "../map/mirror";
import type { AreaCell, AreaId, Cell, Command, EdgeChange, EdgeCoord, EdgeWall, LayerId, Light, LightId, TerrainId } from "../map/types";
import { cellPieces, connectedWalls, edgeKey, nearestEdge, rectOutline, samplePath, vertexPath, wallAt } from "./walls";

export interface Brush {
  layer: LayerId;
  /** Terrain painted by the left button; `null` erases. Right button always erases. */
  terrain: TerrainId | null;
  /** Freehand strokes, a dragged rectangle, a flood fill bounded by the view, the terrain picker,
   * or no tool (the left button pans). */
  shape: "free" | "rect" | "fill" | "pick" | "none";
  /** Paint cells, draw edge walls along grid lines (design/walls.md), or place and edit lights (design/lighting.md). */
  target: "tiles" | "walls" | "lights" | "areas";
  /** Wall placed by the left button in walls mode (a click places a single on a corner, a drag places walls);
   * `null` erases. Erasing works on cells in both modes and removes their tiles and walls together,
   * except an erase (freehand, rectangle or bucket) that starts on a wall or single, which removes only wall pieces. */
  wall: EdgeWall | null;
  /** Lights snap to cell centers and radii to whole tiles; otherwise they move freely. */
  snap: boolean;
  /** Areas mode (design/areas.md): the selected area, which Paint and Rectangle add cells to. */
  area: AreaId | null;
  /** Areas mode: Erase removes cells from their area; the bucket then clears one area's connected cells. */
  erase: boolean;
}

/** A light's settings before it is placed: everything but its id and position. */
export type LightDraft = Omit<Light, "id" | "pos">;

interface Props {
  mirror: MapMirror;
  brush: Brush;
  showEdges: boolean;
  /** Lighting preview (design/lighting.md). */
  lighting: boolean;
  selectedLight: LightId | null;
  /** A light was clicked, placed, or the selection cleared. */
  onSelectLight(id: LightId | null): void;
  /** A light being dragged in from the panel; dropping it on the map places it on the active layer. */
  placing: LightDraft | null;
  /** The drag from the panel ended (dropped or cancelled). */
  onPlaceEnd(error?: unknown): void;
  /** The picker (or Alt + click) hit a painted cell on `layer`. */
  onPick(layer: LayerId, terrain: TerrainId): void;
  /** The picker hit a wall piece on `layer` while drawing walls. */
  onPickWall(layer: LayerId, wall: EdgeWall): void;
  /** Area overlay toggle (design/areas.md). */
  showAreas: boolean;
  /** Roofs toggle. */
  roofs: boolean;
  /** An area was picked or detected, or `null` when the picker hit no area. */
  onSelectArea(id: AreaId | null): void;
  /** A message for the status bar (e.g. a room that is not enclosed). */
  onStatus(message: string): void;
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

/** Hosts the Pixi app and turns pointer input into camera moves and paint strokes. */
export function MapCanvas(props: Props) {
  const { mirror, brush, showEdges, lighting, selectedLight, onSelectLight, placing, onPlaceEnd, onPick, onPickWall, showAreas, roofs } = props;
  const areaCallbacks = useRef(props);
  areaCallbacks.current = props;
  const host = useRef<HTMLDivElement>(null);
  const brushRef = useRef(brush);
  brushRef.current = brush;
  const onPickRef = useRef(onPick);
  onPickRef.current = onPick;
  const onPickWallRef = useRef(onPickWall);
  onPickWallRef.current = onPickWall;
  const updateCursor = useRef<() => void>(null);
  const inputRef = useRef<ReturnType<typeof attachInput>>(null);
  const onPlaceEndRef = useRef(onPlaceEnd);
  onPlaceEndRef.current = onPlaceEnd;
  const view = useRef<MapView>(null);
  const showEdgesRef = useRef(showEdges);
  showEdgesRef.current = showEdges;
  const lightingRef = useRef(lighting);
  lightingRef.current = lighting;
  const selectedRef = useRef(selectedLight);
  selectedRef.current = selectedLight;
  const onSelectLightRef = useRef(onSelectLight);
  onSelectLightRef.current = onSelectLight;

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
        v.setLighting(lightingRef.current);
        v.setLightGizmos(selectedRef.current);
        const input = attachInput(
          app.canvas,
          v,
          mirror,
          () => brushRef.current,
          (l, t) => onPickRef.current(l, t),
          (l, w) => onPickWallRef.current(l, w),
          () => selectedRef.current,
          (id) => onSelectLightRef.current(id),
          (id) => areaCallbacks.current.onSelectArea(id),
          (msg) => areaCallbacks.current.onStatus(msg),
        );
        v.setAreaOverlay(areaCallbacks.current.showAreas, areaCallbacks.current.brush.area);
        v.setRoofs(areaCallbacks.current.roofs);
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
  useEffect(() => view.current?.setLighting(lighting), [lighting]);
  useEffect(() => view.current?.setLightGizmos(selectedLight), [selectedLight]);
  useEffect(() => updateCursor.current?.(), [brush.shape, brush.layer, brush.target, brush.area, brush.erase]);
  useEffect(() => view.current?.setAreaOverlay(showAreas, brush.area), [showAreas, brush.area]);
  useEffect(() => view.current?.setRoofs(roofs), [roofs]);

  // Dragging a light from the panel: follow the pointer anywhere in the window, drop on release.
  useEffect(() => {
    if (!placing) return;
    // Pointer events can still arrive between the drop and React removing these listeners;
    // without this guard they would bring the ghost light back.
    let done = false;
    const move = (e: PointerEvent) => {
      if (!done) inputRef.current?.placeHover(e.clientX, e.clientY, placing);
    };
    const up = (e: PointerEvent) => {
      if (done) return;
      done = true;
      const dropped = inputRef.current?.placeDrop(e.clientX, e.clientY, placing);
      if (dropped) dropped.then(() => onPlaceEndRef.current(), (err) => onPlaceEndRef.current(err));
      else onPlaceEndRef.current();
    };
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || done) return;
      done = true;
      inputRef.current?.placeHover(0, 0, null);
      onPlaceEndRef.current();
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("keydown", key);
    document.body.classList.add("placing-light");
    return () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("keydown", key);
      document.body.classList.remove("placing-light");
      inputRef.current?.placeHover(0, 0, null);
    };
  }, [placing]);

  return <div ref={host} className="map-canvas" />;
}

function attachInput(
  canvas: HTMLCanvasElement,
  view: MapView,
  mirror: MapMirror,
  getBrush: () => Brush,
  onPick: (layer: LayerId, terrain: TerrainId) => void,
  onPickWall: (layer: LayerId, wall: EdgeWall) => void,
  getSelected: () => LightId | null,
  onSelectLight: (id: LightId | null) => void,
  onSelectArea: (id: AreaId | null) => void,
  onStatus: (message: string) => void,
) {
  let spaceHeld = false;
  let panning = false;
  let stroke: {
    layer: LayerId;
    terrain: TerrainId | null;
    shape: Exclude<Brush["shape"], "pick" | "none">;
    cells: Map<string, Cell>;
    /** Walls removed by erasing, keyed by `edgeKey`. */
    edges: Map<string, EdgeChange>;
    /** Lights removed by erasing the cells under them. */
    lights: Map<LightId, Light>;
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
  /** Painting or erasing area cells (design/areas.md); `value` is the area painted, `null` erases. */
  let areaStroke: {
    value: AreaId | null;
    rect: boolean;
    cells: Map<string, AreaCell>;
    start: [number, number];
    last: [number, number];
  } | null = null;
  /** Moving a light, or dragging one of its radius rings. */
  let lightDrag: { layer: LayerId; orig: Light; part: "move" | "bright" | "dim"; moved: boolean } | null = null;
  /** Set after placing a light: the next light Rust adds gets selected. */
  let selectNextAdded = false;
  const lightIds = () => new Set(mirror.allLights().map(({ light }) => light.id));
  let known = lightIds();
  const offLights = mirror.subscribe({
    light: (id) => {
      if (id !== null && selectNextAdded && !known.has(id) && mirror.light(id)) {
        selectNextAdded = false;
        onSelectLight(id);
      }
      known = lightIds();
    },
  });

  /** World position (tile units) for a light at a canvas point: free, or a cell center in snap mode. */
  const lightPosAt = (x: number, y: number): [number, number] => {
    const [wx, wy] = view.screenToWorld(x, y);
    return getBrush().snap ? [Math.floor(wx) + 0.5, Math.floor(wy) + 0.5] : [wx, wy];
  };

  const applyLight = (layer: LayerId, old: Light | null, next: Light | null) =>
    api.apply({ type: "EditLight", layer, old, new: next }).catch((err) => {
      console.error("light edit rejected:", err);
      if (old) mirror.setLight(layer, old.id, old);
      else if (next) mirror.setLight(layer, next.id, null);
    });

  /** The light's layer, if it can be edited (exists and isn't locked). */
  const editableLayer = (light: Light) => {
    const layer = mirror.lightLayer(light.id);
    return layer && !layer.locked ? layer.id : null;
  };

  const lightDown = (e: PointerEvent) => {
    const selected = getSelected();
    const sel = selected === null ? undefined : mirror.light(selected);
    const ring = sel && e.button === 0 ? view.ringAt(e.offsetX, e.offsetY, sel) : null;
    const hit = view.lightAt(e.offsetX, e.offsetY);
    if (e.button === 2 || (hit && getBrush().terrain === null)) {
      // Right button (or the eraser: no terrain to paint) removes the light under the pointer.
      const layer = hit && editableLayer(hit);
      if (!hit || layer == null) return;
      mirror.setLight(layer, hit.id, null);
      void applyLight(layer, hit, null);
      if (hit.id === selected) onSelectLight(null);
      return;
    }
    const target = hit ?? (ring ? sel : undefined);
    if (!target) return onSelectLight(null);
    onSelectLight(target.id);
    const layer = editableLayer(target);
    if (layer != null) lightDrag = { layer, orig: { ...target }, part: hit ? "move" : ring!, moved: false };
  };

  const lightMove = (e: PointerEvent) => {
    if (!lightDrag) {
      const selected = getSelected();
      const sel = selected === null ? undefined : mirror.light(selected);
      const ring = sel && view.ringAt(e.offsetX, e.offsetY, sel);
      canvas.style.cursor = view.lightAt(e.offsetX, e.offsetY) ? "move" : ring ? "ew-resize" : "";
      return;
    }
    const { layer, orig, part } = lightDrag;
    const cur = mirror.light(orig.id);
    if (!cur) return;
    lightDrag.moved = true;
    if (part === "move") return mirror.setLight(layer, orig.id, { ...cur, pos: lightPosAt(e.offsetX, e.offsetY) });
    const [x, y] = view.screenToWorld(e.offsetX, e.offsetY);
    let r = Math.hypot(x - orig.pos[0], y - orig.pos[1]);
    r = getBrush().snap ? Math.max(part === "dim" ? 1 : 0, Math.round(r)) : Math.round(r * 10) / 10;
    // Bright pushes dim out and dim pulls bright in, so 0 ≤ bright ≤ dim holds.
    const next = part === "dim" ? { ...cur, dim: r, bright: Math.min(cur.bright, r) } : { ...cur, bright: r, dim: Math.max(cur.dim, r) };
    mirror.setLight(layer, orig.id, next);
  };

  const lightUp = () => {
    const drag = lightDrag;
    lightDrag = null;
    if (!drag?.moved) return;
    const cur = mirror.light(drag.orig.id);
    if (cur) void applyLight(drag.layer, drag.orig, cur);
  };

  /** Canvas point for a window point, or null when it is outside the canvas. */
  const canvasPoint = (clientX: number, clientY: number): [number, number] | null => {
    const r = canvas.getBoundingClientRect();
    const [x, y] = [clientX - r.left, clientY - r.top];
    return x >= 0 && y >= 0 && x < r.width && y < r.height ? [x, y] : null;
  };

  /** A light dragged in from the panel: preview it under the pointer (null hides it). */
  const placeHover = (clientX: number, clientY: number, draft: LightDraft | null) => {
    const p = draft && canvasPoint(clientX, clientY);
    view.setGhost(p ? { ...draft!, id: -1, pos: lightPosAt(...p) } : null);
  };

  /** Drops a light dragged in from the panel onto the active layer, if released over the map. */
  const placeDrop = (clientX: number, clientY: number, draft: LightDraft) => {
    view.setGhost(null);
    const p = canvasPoint(clientX, clientY);
    if (!p) return;
    selectNextAdded = true;
    return api.apply({ type: "EditLight", layer: getBrush().layer, old: null, new: { ...draft, id: 0, pos: lightPosAt(...p) } });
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
        : mirror.layer(brush.layer)?.locked;
    canvas.style.cursor = panning ? "grabbing" : spaceHeld || brush.shape === "none" ? "grab" : brush.shape === "pick" ? PICK_CURSOR : locked ? "not-allowed" : "";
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

  // Optimistic, like `paint`.
  const paintEdge = (edge: EdgeCoord, wall: EdgeWall | null, s: { layer: LayerId; edges: Map<string, EdgeChange> } = wallStroke!) => {
    const key = edgeKey(edge);
    const change = s.edges.get(key);
    if (change) change.new = wall;
    else s.edges.set(key, { edge, old: mirror.getWall(s.layer, edge), new: wall });
    mirror.setWall(s.layer, edge, wall);
  };

  const commitWalls = () => {
    const s = wallStroke ?? wallErase;
    wallStroke = wallErase = null;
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

  const areaDown = (e: PointerEvent, tile: [number, number]) => {
    const brush = getBrush();
    const erase = e.button === 2 || brush.erase;
    if (brush.shape === "fill" && !erase) {
      // Detection runs in Rust, which knows the walls of every layer.
      api.detectArea(tile, brush.area).then(onSelectArea, (err) => onStatus(String(err)));
      return;
    }
    if (!erase && brush.area === null) return onStatus("Select an area to paint, or use the bucket to detect a room");
    areaStroke = { value: erase ? null : brush.area, rect: brush.shape === "rect", cells: new Map(), start: tile, last: tile };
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
    // Erasing a cell also removes the walls and singles touching it, and the lights on it.
    if (s.terrain === null) {
      for (const piece of cellPieces(x, y)) if (mirror.getWall(s.layer, piece)) paintEdge(piece, null, s);
      const lights = mirror.layer(s.layer)?.lights ?? [];
      for (const l of lights.filter((l) => Math.floor(l.pos[0]) === x && Math.floor(l.pos[1]) === y)) {
        s.lights.set(l.id, l);
        mirror.setLight(s.layer, l.id, null);
        if (l.id === getSelected()) onSelectLight(null);
      }
    }
  };

  const commit = () => {
    if (!stroke) return;
    const { layer, cells, edges, lights } = stroke;
    stroke = null;
    const list = [...cells.values()];
    const walls = [...edges.values()];
    const parts: Command[] = [];
    if (list.length) parts.push({ type: "PaintCells", layer, cells: list });
    if (walls.length) parts.push({ type: "PaintEdges", layer, edges: walls });
    for (const l of lights.values()) parts.push({ type: "EditLight", layer, old: l, new: null });
    if (!parts.length) return;
    // Tiles and walls erased together are one undo step.
    api.apply(parts.length === 1 ? parts[0] : { type: "Batch", commands: parts }).catch((err) => {
      console.error("paint rejected:", err);
      for (const c of list) mirror.set(layer, c.pos[0], c.pos[1], c.old);
      for (const c of walls) mirror.setWall(layer, c.edge, c.old);
      for (const l of lights.values()) mirror.setLight(layer, l.id, l);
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
      if (e.button === 0 && brush.target === "areas") onSelectArea(mirror.areaAt(...tile));
      else if (e.button === 0 && brush.target === "walls") pickWallAt(...view.screenToWorld(e.offsetX, e.offsetY));
      else if (e.button === 0) pickAt(...tile);
      return;
    }
    // No tool: the left button pans.
    if (brush.shape === "none") {
      if (e.button === 0) panning = true;
      return updateCursor();
    }
    // Lights belong to the map, not to a layer, so a locked layer doesn't stop them.
    if (brush.target === "lights") return lightDown(e);
    // Areas belong to the map too.
    if (brush.target === "areas") return areaDown(e, tile);
    const layer = mirror.layer(brush.layer);
    if (!layer || layer.locked) return;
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
    stroke = { layer: layer.id, terrain, shape: brush.shape, cells: new Map(), edges: new Map(), lights: new Map(), start: tile, last: tile };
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
    if (b.shape === "none" && !e.altKey) {
      view.setHover(null);
      if (panning) view.panBy(e.movementX, e.movementY);
      return;
    }
    if (b.target === "lights" && !stroke && !panning && !spaceHeld && b.shape !== "pick" && !e.altKey) {
      view.setHover(null);
      return lightMove(e);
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
    const rectStart = stroke?.shape === "rect" ? stroke.start : areaStroke?.rect ? areaStroke.start : tile;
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
    if (!stroke) return;
    if (stroke.shape === "rect") return void (stroke.last = tile);
    for (const [x, y] of line(stroke.last, tile)) paint(x, y);
    stroke.last = tile;
  };

  const onUp = () => {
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
    if (lightDrag) return lightUp();
    if (areaStroke) {
      const { start: a, last: b, rect } = areaStroke;
      if (rect) {
        for (let y = Math.min(a[1], b[1]); y <= Math.max(a[1], b[1]); y++)
          for (let x = Math.min(a[0], b[0]); x <= Math.max(a[0], b[0]); x++) paintArea(x, y);
        view.setHover(b);
      }
      return commitAreas();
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
    if (e.code === "Space" && !(e.target instanceof HTMLInputElement)) {
      spaceHeld = e.type === "keydown";
      updateCursor();
    }
  };

  const listeners: [EventTarget, string, EventListener][] = [
    [canvas, "pointerdown", onDown as EventListener],
    [canvas, "pointermove", onMove as EventListener],
    [canvas, "pointerup", onUp],
    [
      canvas,
      "pointerleave",
      () => {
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
    detach: () => {
      offLights();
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
