import { useEffect, useRef } from "react";
import { Application } from "pixi.js";
import { MapView } from "./MapView";
import { api } from "../map/api";
import type { LayerMirror, MapMirror } from "../map/mirror";
import type { Cell, LayerId, TerrainId } from "../map/types";

export interface Brush {
  layer: LayerId;
  /** Terrain painted by the left button; `null` erases. Right button always erases. */
  terrain: TerrainId | null;
  /** Freehand strokes, a dragged rectangle, a flood fill bounded by the view, or the terrain picker. */
  shape: "free" | "rect" | "fill" | "pick";
}

interface Props {
  mirror: MapMirror;
  brush: Brush;
  showEdges: boolean;
  /** The picker (or Alt + click) hit a painted cell on `layer`. */
  onPick(layer: LayerId, terrain: TerrainId): void;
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
export function MapCanvas({ mirror, brush, showEdges, onPick }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const brushRef = useRef(brush);
  brushRef.current = brush;
  const onPickRef = useRef(onPick);
  onPickRef.current = onPick;
  const updateCursor = useRef<() => void>(null);
  const view = useRef<MapView>(null);
  const showEdgesRef = useRef(showEdges);
  showEdgesRef.current = showEdges;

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
        const input = attachInput(app.canvas, v, mirror, () => brushRef.current, (l, t) => onPickRef.current(l, t));
        updateCursor.current = input.updateCursor;
        // `resizeTo` only follows window resizes; this also catches layout changes (sidebars).
        const resize = new ResizeObserver(() => app.resize());
        resize.observe(el);
        cleanup = () => {
          resize.disconnect();
          input.detach();
          updateCursor.current = null;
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
  useEffect(() => updateCursor.current?.(), [brush.shape, brush.layer]);

  return <div ref={host} className="map-canvas" />;
}

function attachInput(
  canvas: HTMLCanvasElement,
  view: MapView,
  mirror: MapMirror,
  getBrush: () => Brush,
  onPick: (layer: LayerId, terrain: TerrainId) => void,
) {
  let spaceHeld = false;
  let panning = false;
  let stroke: {
    layer: LayerId;
    terrain: TerrainId | null;
    shape: Exclude<Brush["shape"], "pick">;
    cells: Map<string, Cell>;
    start: [number, number];
    last: [number, number];
  } | null = null;

  const updateCursor = () => {
    const brush = getBrush();
    const locked = mirror.layer(brush.layer)?.locked;
    canvas.style.cursor = spaceHeld ? "grab" : brush.shape === "pick" ? PICK_CURSOR : locked ? "not-allowed" : "";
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

  // Optimistic: paint the mirror now, remember the first old value per cell for rollback.
  const paint = (x: number, y: number) => {
    const s = stroke!;
    const key = `${x},${y}`;
    const cell = s.cells.get(key);
    if (cell) cell.new = s.terrain;
    else s.cells.set(key, { pos: [x, y], old: mirror.get(s.layer, x, y), new: s.terrain });
    mirror.set(s.layer, x, y, s.terrain);
  };

  const commit = () => {
    if (!stroke) return;
    const { layer, cells } = stroke;
    stroke = null;
    if (cells.size === 0) return;
    const list = [...cells.values()];
    api.apply({ type: "PaintCells", layer, cells: list }).catch((err) => {
      console.error("paint rejected:", err);
      for (const c of list) mirror.set(layer, c.pos[0], c.pos[1], c.old);
    });
  };

  const onDown = (e: PointerEvent) => {
    canvas.setPointerCapture(e.pointerId);
    if (e.button === 1 || (e.button === 0 && spaceHeld)) {
      panning = true;
      return;
    }
    if (e.button !== 0 && e.button !== 2) return;
    const brush = getBrush();
    const tile = view.screenToTile(e.offsetX, e.offsetY);
    // Alt is checked on the event too, in case its keydown went elsewhere (another window).
    if (brush.shape === "pick" || e.altKey) {
      if (e.button === 0) pickAt(...tile);
      return;
    }
    const layer = mirror.layer(brush.layer);
    if (!layer || layer.locked) return;
    const terrain = e.button === 2 ? null : brush.terrain;
    stroke = { layer: layer.id, terrain, shape: brush.shape, cells: new Map(), start: tile, last: tile };
    if (brush.shape === "free") paint(...tile);
    if (brush.shape === "fill") {
      for (const [x, y] of flood(mirror, layer, tile, view.visibleCells())) paint(x, y);
      commit();
    }
  };

  const onMove = (e: PointerEvent) => {
    const tile = view.screenToTile(e.offsetX, e.offsetY);
    view.setHover(stroke?.shape === "rect" ? stroke.start : tile, tile);
    updateCursor();
    if (panning) return view.panBy(e.movementX, e.movementY);
    if (!stroke) return;
    if (stroke.shape === "rect") return void (stroke.last = tile);
    for (const [x, y] of line(stroke.last, tile)) paint(x, y);
    stroke.last = tile;
  };

  const onUp = () => {
    panning = false;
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
    [canvas, "pointerleave", () => view.setHover(null)],
    [canvas, "contextmenu", (e) => e.preventDefault()],
    [canvas, "wheel", onWheel as EventListener],
    [window, "keydown", onKey as EventListener],
    [window, "keyup", onKey as EventListener],
  ];
  for (const [t, name, fn] of listeners) t.addEventListener(name, fn, { passive: false });
  return {
    updateCursor,
    detach: () => {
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
