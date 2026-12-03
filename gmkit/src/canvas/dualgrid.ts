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

/** A terrain's sprites. See design/tile-variety.md for variants. */
export interface TerrainTextures {
  /** 16 textures indexed by mask. */
  tiles: Texture[];
  /** Replace the full tile (mask 15), picked by position. Empty = always the atlas's own. */
  variants: Texture[];
  /** Running weight totals, one per variant. */
  cumulative: number[];
  /** Full tiles may be mirrored horizontally. */
  flip: boolean;
}

export interface VariantOptions {
  /** Weight of each variant, row by row. Missing = 1. */
  weights?: number[];
  flip?: boolean;
}

const frame = (source: Texture, x: number, y: number) =>
  new Texture({ source: source.source, frame: new Rectangle(x, y, TILE_SIZE, TILE_SIZE) });

/** Splits a 4×4 atlas into 16 textures indexed by mask, plus optional full-tile variants. */
export function sliceAtlas(atlas: Texture, variants?: { sheet: Texture; cells: [number, number][] }, opts: VariantOptions = {}): TerrainTextures {
  const tiles = Array.from({ length: 16 }, (_, mask) => frame(atlas, ...(cellOrigin(mask) as [number, number])));
  const cells = variants?.cells ?? [];
  const cumulative = cumulativeWeights(cells.length, opts.weights);
  return { tiles, variants: cells.map(([x, y]) => frame(variants!.sheet, x, y)), cumulative, flip: !!opts.flip };
}

/** Running weight totals for `count` variants. Missing weights = 1. */
export const cumulativeWeights = (count: number, weights?: number[] | null) => {
  let total = 0;
  return Array.from({ length: count }, (_, i) => (total += Math.max(0, Math.floor(weights?.[i] ?? 1))));
};

/** The same sprites with this map's variant chances; `null` keeps the library default. */
export const withWeights = (t: TerrainTextures, weights: number[] | null): TerrainTextures =>
  weights ? { ...t, cumulative: cumulativeWeights(t.variants.length, weights) } : t;

/** Pixel origins of the non-empty 32×32 cells of a variants sheet, row by row. */
export function findVariantCells(bitmap: ImageBitmap): [number, number][] {
  const cols = Math.floor(bitmap.width / TILE_SIZE);
  const rows = Math.floor(bitmap.height / TILE_SIZE);
  const ctx = new OffscreenCanvas(bitmap.width, bitmap.height).getContext("2d")!;
  ctx.drawImage(bitmap, 0, 0);
  const { data } = ctx.getImageData(0, 0, bitmap.width, bitmap.height);
  const cells: [number, number][] = [];
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      let filled = false;
      for (let y = 0; y < TILE_SIZE && !filled; y++) {
        for (let x = 0; x < TILE_SIZE && !filled; x++) {
          filled = data[((row * TILE_SIZE + y) * bitmap.width + col * TILE_SIZE + x) * 4 + 3] > 0;
        }
      }
      if (filled) cells.push([col * TILE_SIZE, row * TILE_SIZE]);
    }
  }
  return cells;
}

/** MurmurHash3 finalizer: scrambles all 32 bits. */
const fmix = (h: number) => {
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return (h ^ (h >>> 16)) >>> 0;
};

/** Deterministic 32-bit hash of a tile position and the map seed. Mixing per input avoids diagonal repeats. */
export const hash2 = (x: number, y: number, seed: number) => fmix(fmix(fmix(seed ^ 0x9e3779b9) ^ x) ^ y);

/** Texture and mirroring for display tile (x, y) with corner mask `mask`. */
export function pickTile(t: TerrainTextures, mask: number, x: number, y: number, seed: number) {
  if (mask !== 15 || (!t.variants.length && !t.flip)) return { texture: t.tiles[mask], flip: false };
  const h = hash2(x, y, seed);
  const total = t.cumulative[t.cumulative.length - 1] ?? 0;
  const i = total > 0 ? t.cumulative.findIndex((c) => h % total < c) : -1;
  return { texture: i < 0 ? t.tiles[15] : t.variants[i], flip: t.flip && ((h >>> 24) & 1) === 1 };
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
