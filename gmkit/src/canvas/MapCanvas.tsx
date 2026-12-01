import { useEffect, useRef } from "react";
import { Application } from "pixi.js";
import { MapView } from "./MapView";
import { api } from "../map/api";
import type { MapMirror } from "../map/mirror";
import type { Cell, LayerId, TerrainId } from "../map/types";

export interface Brush {
  layer: LayerId;
  /** Terrain painted by the left button; `null` erases. Right button always erases. */
  terrain: TerrainId | null;
}

interface Props {
  mirror: MapMirror;
  brush: Brush;
  showEdges: boolean;
}

/** Hosts the Pixi app and turns pointer input into camera moves and paint strokes. */
export function MapCanvas({ mirror, brush, showEdges }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const brushRef = useRef(brush);
  brushRef.current = brush;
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
        const detach = attachInput(app.canvas, v, mirror, () => brushRef.current);
        cleanup = () => {
          detach();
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

  return <div ref={host} className="map-canvas" />;
}

function attachInput(canvas: HTMLCanvasElement, view: MapView, mirror: MapMirror, getBrush: () => Brush) {
  let spaceHeld = false;
  let panning = false;
  let stroke: { layer: LayerId; terrain: TerrainId | null; cells: Map<string, Cell>; last: [number, number] } | null = null;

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
    stroke = { layer: brush.layer, terrain: e.button === 2 ? null : brush.terrain, cells: new Map(), last: tile };
    paint(...tile);
  };

  const onMove = (e: PointerEvent) => {
    const tile = view.screenToTile(e.offsetX, e.offsetY);
    view.setHover(tile);
    if (panning) return view.panBy(e.movementX, e.movementY);
    if (!stroke) return;
    for (const [x, y] of line(stroke.last, tile)) paint(x, y);
    stroke.last = tile;
  };

  const onUp = () => {
    panning = false;
    commit();
  };

  const onWheel = (e: WheelEvent) => {
    e.preventDefault();
    view.zoomAt(e.offsetX, e.offsetY, Math.exp(-e.deltaY * 0.0015));
  };

  const onKey = (e: KeyboardEvent) => {
    if (e.code === "Space" && !(e.target instanceof HTMLInputElement)) {
      spaceHeld = e.type === "keydown";
      canvas.style.cursor = spaceHeld ? "grab" : "";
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
  return () => {
    for (const [t, name, fn] of listeners) t.removeEventListener(name, fn);
  };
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
