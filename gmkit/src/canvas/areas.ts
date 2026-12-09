// Area cells as rectangles, for the editor overlay and the indoor ambient fill (design/areas.md).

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
