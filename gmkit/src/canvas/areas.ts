// Area cells as rectangles, for the editor overlay and the indoor ambient fill (design/areas.md).

import type { Graphics } from "pixi.js";
import { CHUNK_SIZE, parseKey } from "../map/types";
import type { AreaId, EdgeCoord } from "../map/types";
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

/** Fills the cells of areas with their own ambient, as the light pass's starting light. */
export function drawAreaAmbient(g: Graphics, mirror: MapMirror) {
  g.clear();
  const own = new Map<AreaId, number>();
  for (const area of mirror.areas) {
    // Rooms use their building's ambient.
    const a = mirror.rootArea(area.id);
    if (!a || a.ambient === "Outdoor") continue;
    const { color, level } = a.ambient.Own;
    const rgb = [(color >> 16) & 255, (color >> 8) & 255, color & 255].map((c) => Math.round(c * level));
    own.set(area.id, (rgb[0] << 16) | (rgb[1] << 8) | rgb[2]);
  }
  for (const [x, y, w, a] of areaRuns(mirror)) {
    const color = own.get(a);
    if (color !== undefined) g.rect(x * TILE_SIZE, y * TILE_SIZE, w * TILE_SIZE, TILE_SIZE).fill({ color });
  }
}

/** True if any area replaces the map ambient, so the light pass can't be skipped. */
export const hasIndoorAmbient = (mirror: MapMirror) => mirror.areas.some((a) => a.parent === null && a.ambient !== "Outdoor");

/** A run of border edges light passes through, both ways (design/areas.md, Openings). Tile units. */
export interface Opening {
  /** Building (or plain area) the light falls into; masked to its cells, rooms included. */
  root: AreaId;
  reach: number;
  a: [number, number];
  b: [number, number];
  /** Unit normal pointing into the area. */
  n: [number, number];
}

/** Openings of every area with its own ambient: border edges to outdoor cells that don't block light. */
export function openings(mirror: MapMirror): Opening[] {
  const blocks = (x: number, y: number) =>
    mirror.layers.some((l) => {
      const t = mirror.get(l, x, y);
      return t !== null && !!l.terrains.find((tt) => tt.id === t)?.blocks_light;
    });
  const wall = (edge: EdgeCoord) => mirror.layers.some((l) => mirror.getWall(l, edge) !== null);
  const outdoor = (x: number, y: number) => {
    const a = mirror.areaAt(x, y);
    return a === null || mirror.rootArea(a)?.ambient === "Outdoor";
  };
  // Per root, side and grid line: positions along the line of open edges.
  const runs = new Map<string, { root: AreaId; reach: number; side: number; line: number; at: number[] }>();
  for (const [key, chunk] of mirror.areaChunks) {
    const [cx, cy] = parseKey(key);
    chunk.forEach((id, i) => {
      if (id === null) return;
      const root = mirror.rootArea(id);
      if (!root || root.ambient === "Outdoor" || root.opening_reach <= 0) return;
      const x = cx * CHUNK_SIZE + (i % CHUNK_SIZE);
      const y = cy * CHUNK_SIZE + Math.floor(i / CHUNK_SIZE);
      if (blocks(x, y)) return;
      // side: 0 N, 1 S, 2 W, 3 E; the edge, its grid line and position along it.
      const sides: [number, number, EdgeCoord, number, number][] = [
        [x, y - 1, { cell: [x, y], side: "Top" }, y, x],
        [x, y + 1, { cell: [x, y + 1], side: "Top" }, y + 1, x],
        [x - 1, y, { cell: [x, y], side: "Left" }, x, y],
        [x + 1, y, { cell: [x + 1, y], side: "Left" }, x + 1, y],
      ];
      sides.forEach(([nx, ny, edge, line, at], side) => {
        if (!outdoor(nx, ny) || blocks(nx, ny) || wall(edge)) return;
        const k = `${root.id}|${side}|${line}`;
        let run = runs.get(k);
        if (!run) runs.set(k, (run = { root: root.id, reach: root.opening_reach, side, line, at: [] }));
        run.at.push(at);
      });
    });
  }
  const normals: [number, number][] = [
    [0, 1],
    [0, -1],
    [1, 0],
    [-1, 0],
  ];
  const out: Opening[] = [];
  for (const { root, reach, side, line, at } of runs.values()) {
    at.sort((p, q) => p - q);
    let start = 0;
    for (let i = 1; i <= at.length; i++) {
      if (i < at.length && at[i] === at[i - 1] + 1) continue;
      const [from, to] = [at[start], at[i - 1] + 1];
      const horizontal = side < 2;
      out.push({
        root,
        reach,
        a: horizontal ? [from, line] : [line, from],
        b: horizontal ? [to, line] : [line, to],
        n: normals[side],
      });
      start = i;
    }
  }
  return out;
}

/** An area's own ambient as linear 0–1 rgb (black for Outdoor): what shines out of its openings. */
export function ownAmbient(mirror: MapMirror, id: AreaId) {
  const a = mirror.rootArea(id)?.ambient;
  if (!a || a === "Outdoor") return [0, 0, 0];
  const { color, level } = a.Own;
  return [(color >> 16) & 255, (color >> 8) & 255, color & 255].map((c) => (c / 255) * level);
}

/** Fills `g` with the cells of `root` and its rooms: the mask for its openings' light. */
export function drawAreaMask(g: Graphics, mirror: MapMirror, root: AreaId) {
  g.clear();
  for (const [x, y, w, a] of areaRuns(mirror)) {
    if (mirror.rootArea(a)?.id === root) g.rect(x * TILE_SIZE, y * TILE_SIZE, w * TILE_SIZE, TILE_SIZE).fill({ color: 0xffffff });
  }
}

/** Fills `g` with the cells of area `id` alone (a room, or a building's cells outside its rooms). */
export function drawCellsMask(g: Graphics, mirror: MapMirror, id: AreaId) {
  g.clear();
  for (const [x, y, w, a] of areaRuns(mirror)) {
    if (a === id) g.rect(x * TILE_SIZE, y * TILE_SIZE, w * TILE_SIZE, TILE_SIZE).fill({ color: 0xffffff });
  }
}
