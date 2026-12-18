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

/** Scales a 0xRRGGBB color's channels by `f` (above 1 lightens, toward white). */
const shade = (c: number, f: number) => {
  const ch = [(c >> 16) & 255, (c >> 8) & 255, c & 255].map((v) => Math.round(f >= 1 ? v + (255 - v) * (f - 1) : v * f));
  return (ch[0] << 16) | (ch[1] << 8) | ch[2];
};
const SHADES = [1.25, 0.7, 1.5, 0.5, 1.1, 0.85];

/** Overlay color per area: its own, or for a room a shade of its building's. */
export function areaColors(mirror: MapMirror) {
  const colors = new Map<AreaId, number>();
  for (const a of mirror.areas) {
    if (a.parent === null) {
      colors.set(a.id, a.color);
      mirror.roomsOf(a.id).forEach((r, i) => colors.set(r.id, shade(a.color, SHADES[i % SHADES.length])));
    }
  }
  return colors;
}

/** Fills every area in its color and outlines its border; the selected area's border is thicker. */
export function drawAreaOverlay(g: Graphics, mirror: MapMirror, selected: AreaId | null, px: number) {
  g.clear();
  const colors = areaColors(mirror);
  for (const [x, y, w, a] of areaRuns(mirror)) {
    g.rect(x * TILE_SIZE, y * TILE_SIZE, w * TILE_SIZE, TILE_SIZE).fill({ color: colors.get(a) ?? 0xffffff, alpha: 0.35 });
  }
  // Border: cell sides whose neighbour is in another area (or none), stroked once per area.
  const borders = new Map<AreaId, number[]>();
  for (const [key, chunk] of mirror.areaChunks) {
    const [cx, cy] = parseKey(key);
    chunk.forEach((a, i) => {
      if (a === null) return;
      const x = cx * CHUNK_SIZE + (i % CHUNK_SIZE);
      const y = cy * CHUNK_SIZE + Math.floor(i / CHUNK_SIZE);
      const [x0, y0, x1, y1] = [x * TILE_SIZE, y * TILE_SIZE, (x + 1) * TILE_SIZE, (y + 1) * TILE_SIZE];
      let lines = borders.get(a);
      if (!lines) borders.set(a, (lines = []));
      if (mirror.areaAt(x, y - 1) !== a) lines.push(x0, y0, x1, y0);
      if (mirror.areaAt(x, y + 1) !== a) lines.push(x0, y1, x1, y1);
      if (mirror.areaAt(x - 1, y) !== a) lines.push(x0, y0, x0, y1);
      if (mirror.areaAt(x + 1, y) !== a) lines.push(x1, y0, x1, y1);
    });
  }
  for (const [a, lines] of borders) {
    for (let i = 0; i < lines.length; i += 4) g.moveTo(lines[i], lines[i + 1]).lineTo(lines[i + 2], lines[i + 3]);
    const sel = a === selected;
    g.stroke({ color: sel ? 0xffffff : (colors.get(a) ?? 0xffffff), alpha: sel ? 1 : 0.9, width: (sel ? 3 : 1.5) * px });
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

/** Fills every area's cells with its base light, replacing the sky in the light pass. `sky` = sky color × level. */
export function drawAreaAmbient(g: Graphics, mirror: MapMirror, sky: number) {
  g.clear();
  const base = new Map<AreaId, number | null>();
  for (const [x, y, w, a] of areaRuns(mirror)) {
    if (!base.has(a)) base.set(a, baseLight(mirror, a, sky));
    const color = base.get(a);
    if (color != null) g.rect(x * TILE_SIZE, y * TILE_SIZE, w * TILE_SIZE, TILE_SIZE).fill({ color });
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

/** Fills `g` with the cells of area `id` alone (a room, or a building's cells outside its rooms). */
export function drawCellsMask(g: Graphics, mirror: MapMirror, id: AreaId) {
  g.clear();
  for (const [x, y, w, a] of areaRuns(mirror)) {
    if (a === id) g.rect(x * TILE_SIZE, y * TILE_SIZE, w * TILE_SIZE, TILE_SIZE).fill({ color: 0xffffff });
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
