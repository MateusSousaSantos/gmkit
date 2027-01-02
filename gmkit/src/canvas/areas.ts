// Area cells as rectangles, for the editor overlay, base light and roof shadows (design/areas.md).

import type { Graphics } from "pixi.js";
import { CHUNK_SIZE, parseKey } from "../map/types";
import type { AreaId } from "../map/types";
import type { MapMirror } from "../map/mirror";
import { TILE_SIZE } from "./dualgrid";

/** Runs of cells in one row that belong to the same area: [x, y, width, area]. */
export function* areaRuns(mirror: MapMirror): Generator<[number, number, number, AreaId]> {
  for (const [key, chunk] of mirror.areaChunks) {
    const [cx, cy] = parseKey(key);
    for (let row = 0; row < CHUNK_SIZE; row++) {
      let start = 0;
      for (let col = 1; col <= CHUNK_SIZE; col++) {
        const a = chunk[row * CHUNK_SIZE + start];
        if (col < CHUNK_SIZE && chunk[row * CHUNK_SIZE + col] === a) continue;
        if (a !== null) yield [cx * CHUNK_SIZE + start, cy * CHUNK_SIZE + row, col - start, a];
        start = col;
      }
    }
  }
}

/** Middle of the box around an area and its rooms, tiles; null without cells. */
export function areaCenter(mirror: MapMirror, id: AreaId): [number, number] | null {
  let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const [x, y, w, a] of areaRuns(mirror)) {
    if (a !== id && mirror.area(a)?.parent !== id) continue;
    [x0, y0, x1, y1] = [Math.min(x0, x), Math.min(y0, y), Math.max(x1, x + w), Math.max(y1, y + 1)];
  }
  return x0 === Infinity ? null : [(x0 + x1) / 2, (y0 + y1) / 2];
}

/** Two lights added, each 0xRRGGBB, channels capped at full. */
export const addLight = (a: number, b: number) =>
  [16, 8, 0].reduce((sum, s) => sum | (Math.min(255, ((a >> s) & 255) + ((b >> s) & 255)) << s), 0);

/** Scales a 0xRRGGBB color's channels by `f` (above 1 lightens, toward white). */
const shade = (c: number, f: number) => {
  const ch = [(c >> 16) & 255, (c >> 8) & 255, c & 255].map((v) => Math.round(f >= 1 ? v + (255 - v) * (f - 1) : v * f));
  return (ch[0] << 16) | (ch[1] << 8) | ch[2];
};
const SHADES = [1.25, 0.7, 1.5, 0.5, 1.1, 0.85];

/** Overlay color per area: its own, or for a room a shade of its building's. */
export function areaColors(mirror: Pick<MapMirror, "areas" | "roomsOf">) {
  const colors = new Map<AreaId, number>();
  for (const a of mirror.areas) {
    if (a.parent === null) {
      colors.set(a.id, a.color);
      mirror.roomsOf(a.id).forEach((r, i) => colors.set(r.id, shade(a.color, SHADES[i % SHADES.length])));
    }
  }
  return colors;
}

/** Whether a light-blocking terrain (thick wall) fills cell (x, y) on any visible layer. */
export function blocksLightAt(mirror: MapMirror, x: number, y: number) {
  return mirror.layers.some((l) => {
    const t = l.visible ? mirror.get(l, x, y) : null;
    return t !== null && !!l.terrains.find((tr) => tr.id === t)?.blocks_light;
  });
}

/**
 * Where each area really ends, on the half-tile grid (design/areas.md, Outline): its cells, plus the
 * near half of every thick-wall cell beside them (and the corner quarter between two), up to the line
 * where light stops (design/lighting.md). Edge walls already sit on cell sides.
 */
export interface AreaShape {
  /** Half-tile row runs: [hx, hy, width, area]. Half-tile hx covers x = hx / 2 .. (hx + 1) / 2 tiles. */
  runs: [number, number, number, AreaId][];
  /** The area of half-tile (hx, hy), or null. */
  at(hx: number, hy: number): AreaId | null;
}

let shapeCache: { mirror: MapMirror; version: number; shape: AreaShape } | null = null;

export function areaShape(mirror: MapMirror): AreaShape {
  if (shapeCache?.mirror === mirror && shapeCache.version === mirror.shapeVersion) return shapeCache.shape;
  const halves = new Map<string, AreaId>();
  const put = (hx: number, hy: number, a: AreaId) => {
    const k = `${hx},${hy}`;
    if (!halves.has(k)) halves.set(k, a);
  };
  const wall = new Map<string, boolean>();
  // A thick-wall cell no area claims: the areas beside it reach into it.
  const freeWall = (x: number, y: number) => {
    const k = `${x},${y}`;
    let w = wall.get(k);
    if (w === undefined) wall.set(k, (w = mirror.areaAt(x, y) === null && blocksLightAt(mirror, x, y)));
    return w;
  };
  for (const [x, y, w, a] of areaRuns(mirror)) {
    for (let cx = x; cx < x + w; cx++) {
      const [hx, hy] = [2 * cx, 2 * y];
      put(hx, hy, a), put(hx + 1, hy, a), put(hx, hy + 1, a), put(hx + 1, hy + 1, a);
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        if (!freeWall(cx + dx, y + dy)) continue;
        // The two half-tiles of the wall cell that touch this cell.
        const nx = 2 * (cx + dx) + (dx === 1 ? 0 : dx === -1 ? 1 : 0);
        const ny = 2 * (y + dy) + (dy === 1 ? 0 : dy === -1 ? 1 : 0);
        if (dx) put(nx, ny, a), put(nx, ny + 1, a);
        else put(nx, ny, a), put(nx + 1, ny, a);
      }
      for (const [dx, dy] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) {
        if (freeWall(cx + dx, y + dy) && freeWall(cx + dx, y) && freeWall(cx, y + dy)) put(2 * (cx + dx) + (dx > 0 ? 0 : 1), 2 * (y + dy) + (dy > 0 ? 0 : 1), a);
      }
    }
  }
  const rows = new Map<number, [number, AreaId][]>();
  for (const [k, a] of halves) {
    const [hx, hy] = k.split(",").map(Number);
    let row = rows.get(hy);
    if (!row) rows.set(hy, (row = []));
    row.push([hx, a]);
  }
  const runs: AreaShape["runs"] = [];
  for (const [hy, row] of rows) {
    row.sort((p, q) => p[0] - q[0]);
    let [start, a] = row[0];
    let last = start;
    for (let i = 1; i <= row.length; i++) {
      if (i < row.length && row[i][0] === last + 1 && row[i][1] === a) {
        last++;
        continue;
      }
      runs.push([start, hy, last - start + 1, a]);
      if (i < row.length) [start, a] = row[i], (last = start);
    }
  }
  const shape = { runs, at: (hx: number, hy: number) => halves.get(`${hx},${hy}`) ?? null };
  shapeCache = { mirror, version: mirror.shapeVersion, shape };
  return shape;
}

const HALF = TILE_SIZE / 2;

/**
 * Whether light stops along the border piece of half-tile row/column `line` at half-tile `step`:
 * an edge wall on that grid line (not a window or an open door), a thick wall on either side, or a line inside a thick wall
 * (where an area's shape ends in one, which is where light stops).
 */
function borderBlocks(mirror: MapMirror, horizontal: boolean, line: number, step: number) {
  if (line % 2 !== 0) return true;
  const [l, s] = [line / 2, Math.floor(step / 2)];
  const [x, y] = horizontal ? [s, l] : [l, s];
  const [bx, by] = horizontal ? [s, l - 1] : [l - 1, s];
  if (blocksLightAt(mirror, x, y) || blocksLightAt(mirror, bx, by)) return true;
  const edge = { cell: [x, y] as [number, number], side: horizontal ? ("Top" as const) : ("Left" as const) };
  return mirror.layers.some((layer) => layer.visible && mirror.wallStopsLight(layer, edge));
}

const DASH = 5;
const GAP = HALF / 2 - DASH;

/**
 * Fills every area in its color (if `filled`) and outlines where it ends (walls included): solid where light stops,
 * dashed across openings (windows, open doors, gaps between walls). The selected area's border is thicker and white.
 */
export function drawAreaOverlay(g: Graphics, mirror: MapMirror, selected: AreaId | null, px: number, filled = true) {
  g.clear();
  const colors = areaColors(mirror);
  const { runs, at } = areaShape(mirror);
  const borders = new Map<AreaId, number[]>();
  // Border pieces in px; an open one is drawn as two dashes.
  const piece = (lines: number[], horizontal: boolean, line: number, step: number) => {
    const [ax, ay] = horizontal ? [step * HALF, line * HALF] : [line * HALF, step * HALF];
    const [dx, dy] = horizontal ? [1, 0] : [0, 1];
    if (borderBlocks(mirror, horizontal, line, step)) return lines.push(ax, ay, ax + dx * HALF, ay + dy * HALF);
    for (const o of [GAP / 2, GAP / 2 + DASH + GAP]) lines.push(ax + dx * o, ay + dy * o, ax + dx * (o + DASH), ay + dy * (o + DASH));
  };
  for (const [hx, hy, w, a] of runs) {
    if (filled) g.rect(hx * HALF, hy * HALF, w * HALF, HALF).fill({ color: colors.get(a) ?? 0xffffff, alpha: 0.35 });
    let lines = borders.get(a);
    if (!lines) borders.set(a, (lines = []));
    if (at(hx - 1, hy) !== a) piece(lines, false, hx, hy);
    if (at(hx + w, hy) !== a) piece(lines, false, hx + w, hy);
    for (let x = hx; x < hx + w; x++) {
      if (at(x, hy - 1) !== a) piece(lines, true, hy, x);
      if (at(x, hy + 1) !== a) piece(lines, true, hy + 1, x);
    }
  }
  for (const [a, lines] of borders) {
    for (let i = 0; i < lines.length; i += 4) g.moveTo(lines[i], lines[i + 1]).lineTo(lines[i + 2], lines[i + 3]);
    const sel = a === selected;
    g.stroke({ color: sel ? 0xffffff : (colors.get(a) ?? 0xffffff), alpha: sel ? 1 : 0.9, width: (sel ? 3 : filled ? 1.5 : 2) * px });
  }
}

/** An area's base light (its building's, for a room) as 0xRRGGBB, given the sky's lit color (design/areas.md, Light). */
export function baseLight(mirror: MapMirror, id: AreaId, sky: number): number | null {
  const a = mirror.rootArea(id);
  if (!a) return null;
  const [color, level] = "Own" in a.ambient ? [a.ambient.Own.color, a.ambient.Own.level] : [sky, a.ambient.Sky.share];
  const rgb = [(color >> 16) & 255, (color >> 8) & 255, color & 255].map((c) => Math.round(c * level));
  return (rgb[0] << 16) | (rgb[1] << 8) | rgb[2];
}

/** What weather does over area `id` (design/weather.md, Indoors): lands on its roof, falls inside, or stays out. */
export function weatherOver(mirror: MapMirror, id: AreaId, roofsShown: boolean): "roof" | "inside" | "none" {
  const root = mirror.rootArea(id);
  if (roofsShown && root?.roof && !mirror.isOpen(id)) return "roof";
  return root?.covered && !root.weather_inside ? "none" : "inside";
}

/**
 * Replaces the open-air light in the weather's light (design/weather.md, Light on weather) on every area
 * the weather falls inside: its base light, plus the sun unless the area is covered. `sky`, `sun` = color × level.
 */
export function drawAreaAir(g: Graphics, mirror: MapMirror, sky: number, sun: number) {
  g.clear();
  for (const [hx, hy, w, a] of areaShape(mirror).runs) {
    const base = baseLight(mirror, a, sky);
    if (base === null) continue;
    const color = mirror.rootArea(a)?.covered ? base : addLight(base, sun);
    g.rect(hx * HALF, hy * HALF, w * HALF, HALF).fill({ color });
  }
}

/** Fills the shape of every area whose roof the weather lands on. */
export function drawRoofedAreas(g: Graphics, mirror: MapMirror, roofsShown: boolean) {
  g.clear();
  for (const [hx, hy, w, a] of areaShape(mirror).runs) {
    if (weatherOver(mirror, a, roofsShown) === "roof") g.rect(hx * HALF, hy * HALF, w * HALF, HALF).fill({ color: 0xffffff });
  }
}

/** Fills every area's shape with its base light, replacing the sky in the light pass. `sky` = sky color × level. */
export function drawAreaAmbient(g: Graphics, mirror: MapMirror, sky: number) {
  g.clear();
  const base = new Map<AreaId, number | null>();
  for (const [hx, hy, w, a] of areaShape(mirror).runs) {
    if (!base.has(a)) base.set(a, baseLight(mirror, a, sky));
    const color = base.get(a);
    if (color != null) g.rect(hx * HALF, hy * HALF, w * HALF, HALF).fill({ color });
  }
}

/** Whether the cell is under a covered area's roof (a room follows its building). */
export function coveredAt(mirror: MapMirror, x: number, y: number) {
  const a = mirror.areaAt(x, y);
  return a !== null && !!mirror.rootArea(a)?.covered;
}

/**
 * Covered cells as row runs [x, y, width], their outline as edges [ax, ay, bx, by] (tiles), each
 * running so that the outside is on its right-hand normal (ab.y, −ab.x), and their convex outer corners
 * as [x, y, sx, sy] (sx, sy: the outside quadrant's direction).
 */
export function coveredShape(mirror: MapMirror) {
  const runs: [number, number, number][] = [];
  const edges: [number, number, number, number][] = [];
  const corners: [number, number, number, number][] = [];
  for (const [x, y, w, a] of areaRuns(mirror)) {
    if (!mirror.rootArea(a)?.covered) continue;
    runs.push([x, y, w]);
    for (let cx = x; cx < x + w; cx++) {
      // A corner is convex when neither cell beside it along the edges is covered.
      for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
        if (!coveredAt(mirror, cx + sx, y) && !coveredAt(mirror, cx, y + sy)) corners.push([cx + (sx + 1) / 2, y + (sy + 1) / 2, sx, sy]);
      }
      if (!coveredAt(mirror, cx, y - 1)) edges.push([cx, y, cx + 1, y]);
      if (!coveredAt(mirror, cx, y + 1)) edges.push([cx + 1, y + 1, cx, y + 1]);
    }
    if (!coveredAt(mirror, x - 1, y)) edges.push([x, y + 1, x, y]);
    if (!coveredAt(mirror, x + w, y)) edges.push([x + w, y, x + w, y + 1]);
  }
  return { runs, edges, corners };
}

/** Fills `g` with the shape of area `id` alone (a room, or a building's cells outside its rooms). */
export function drawCellsMask(g: Graphics, mirror: MapMirror, id: AreaId) {
  g.clear();
  for (const [hx, hy, w, a] of areaShape(mirror).runs) {
    if (a === id) g.rect(hx * HALF, hy * HALF, w * HALF, HALF).fill({ color: 0xffffff });
  }
}

/** How many edge-connected pieces an area's own cells form (design/areas.md, Editor: Split). */
export function pieceCount(mirror: MapMirror, id: AreaId) {
  const cells = new Set<string>();
  for (const [x, y, w, a] of areaRuns(mirror)) if (a === id) for (let cx = x; cx < x + w; cx++) cells.add(`${cx},${y}`);
  const seen = new Set<string>();
  let count = 0;
  for (const start of cells) {
    if (seen.has(start)) continue;
    count++;
    const stack = [start];
    seen.add(start);
    while (stack.length) {
      const [x, y] = stack.pop()!.split(",").map(Number);
      for (const k of [`${x + 1},${y}`, `${x - 1},${y}`, `${x},${y + 1}`, `${x},${y - 1}`]) {
        if (cells.has(k) && !seen.has(k)) {
          seen.add(k);
          stack.push(k);
        }
      }
    }
  }
  return count;
}
