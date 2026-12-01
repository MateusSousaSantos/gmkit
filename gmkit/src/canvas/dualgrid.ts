// Dual grid math: display tiles sit half a tile off the data grid and pick
// 1 of 16 atlas sprites from their 4 corner cells. See design/dual-grid.md.

import { Rectangle, Texture } from "pixi.js";

export const TILE_SIZE = 32;
const ATLAS_COLS = 4;

/**
 * Corner mask of each atlas cell, row by row: the standard 4×4 dual grid sheet,
 * whose tiles join into one seamless blob (layout of design/dual-grid.md).
 */
// prettier-ignore
const SHEET = [
  4, 10, 13, 12,
  9, 14, 15, 7,
  2, 3, 11, 5,
  0, 8, 6, 1,
];
/** Atlas cell index for each mask. */
const CELL_OF_MASK = SHEET.reduce<number[]>((cells, mask, cell) => ((cells[mask] = cell), cells), []);
const cellOrigin = (mask: number) => {
  const cell = CELL_OF_MASK[mask];
  return [(cell % ATLAS_COLS) * TILE_SIZE, Math.floor(cell / ATLAS_COLS) * TILE_SIZE];
};

/** Data cell offsets of display tile (x, y)'s corners, in mask bit order TL=1 TR=2 BL=4 BR=8. */
export const CORNERS = [
  [-1, -1],
  [0, -1],
  [-1, 0],
  [0, 0],
] as const;

/** Display tiles whose corners include data cell (x, y). */
export const tilesTouching = (x: number, y: number): [number, number][] => [
  [x, y],
  [x + 1, y],
  [x, y + 1],
  [x + 1, y + 1],
];

/**
 * Sprites for a display tile from its corner priorities (-1 = empty):
 * one [priority, mask] per distinct terrain, bottom to top. Lower terrains
 * also cover corners of higher ones, so edges never show holes.
 */
export function tileParts(corners: number[]): [number, number][] {
  const parts: [number, number][] = [];
  for (const p of [...new Set(corners)].filter((p) => p >= 0).sort((a, b) => a - b)) {
    let mask = 0;
    corners.forEach((c, bit) => c >= p && (mask |= 1 << bit));
    parts.push([p, mask]);
  }
  return parts;
}

/** Splits a 4×4 atlas into 16 textures indexed by mask. */
export function sliceAtlas(atlas: Texture): Texture[] {
  return Array.from({ length: 16 }, (_, mask) => {
    const [x, y] = cellOrigin(mask);
    return new Texture({ source: atlas.source, frame: new Rectangle(x, y, TILE_SIZE, TILE_SIZE) });
  });
}

/**
 * Placeholder atlas in a flat color: filled quadrants, with a quadrant rounded
 * when neither neighbour is filled. Rounding is centred on the tile corner (a
 * data cell's centre), so a lone painted cell draws as a circle.
 */
export function placeholderAtlas(color: number): Texture {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = TILE_SIZE * ATLAS_COLS;
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = `#${color.toString(16).padStart(6, "0")}`;
  const h = TILE_SIZE / 2;
  // Per corner bit: quadrant offset, its two edge neighbours, and the arc start angle (toward the tile centre).
  const quads = [
    { dx: 0, dy: 0, adj: [1, 2], from: 0 },
    { dx: h, dy: 0, adj: [0, 3], from: 0.5 * Math.PI },
    { dx: 0, dy: h, adj: [0, 3], from: 1.5 * Math.PI },
    { dx: h, dy: h, adj: [1, 2], from: Math.PI },
  ];
  for (let mask = 0; mask < 16; mask++) {
    const [ox, oy] = cellOrigin(mask);
    quads.forEach((q, bit) => {
      if (!(mask & (1 << bit))) return;
      ctx.beginPath();
      if (q.adj.some((b) => mask & (1 << b))) ctx.rect(ox + q.dx, oy + q.dy, h, h);
      else {
        // The quadrant's outer corner is the tile corner touching this data cell's centre.
        const x = ox + q.dx * 2;
        const y = oy + q.dy * 2;
        ctx.moveTo(x, y);
        ctx.arc(x, y, h, q.from, q.from + Math.PI / 2);
      }
      ctx.fill();
    });
  }
  return Texture.from(canvas, true);
}
