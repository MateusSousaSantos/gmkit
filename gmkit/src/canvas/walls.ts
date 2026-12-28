// Edge wall sprites: each grid vertex picks 1 of 16 sprites from the walls on
// its 4 edges, or the single piece when it only holds a corner. See design/walls.md.

import { Rectangle, Texture } from "pixi.js";
import { TILE_SIZE } from "./dualgrid";
import type { EdgeCoord, EdgeWall } from "../map/types";

const COLS = 4;
/** Vertex mask of each atlas cell (N=1 E=2 S=4 W=8); the cells join into one picture. 0 is the single piece. */
// prettier-ignore
const SHEET = [
  4, 6, 14, 12,
  5, 7, 15, 13,
  1, 3, 11, 9,
  0, 2, 10, 8,
];
const CELL_OF_MASK = SHEET.reduce<number[]>((cells, mask, cell) => ((cells[mask] = cell), cells), []);
const maskOrigin = (mask: number): [number, number] => {
  const cell = CELL_OF_MASK[mask];
  return [(cell % COLS) * TILE_SIZE, Math.floor(cell / COLS) * TILE_SIZE];
};

/** A wall type's 16 vertex textures, indexed by mask; with a cut (`vertexParts`), the piece without that half. */
export type WallTextures = (mask: number, cut?: number) => Texture;

/** Splits a 128×128 wall atlas. */
export function sliceWallAtlas(atlas: Texture): WallTextures {
  const pieces = new Map<number, Texture>();
  return (mask, cut = 0) => {
    const key = cut * 16 + mask;
    let piece = pieces.get(key);
    if (!piece) {
      const [x, y] = maskOrigin(mask);
      const half = TILE_SIZE / 2;
      const [x0, y0] = [cut & 8 ? half : 0, cut & 1 ? half : 0];
      const [w, h] = [(cut & 2 ? half : TILE_SIZE) - x0, (cut & 4 ? half : TILE_SIZE) - y0];
      // `trim` keeps what is left where it was in the whole piece.
      const frame = new Rectangle(x + x0, y + y0, w, h);
      pieces.set(key, (piece = new Texture({ source: atlas.source, frame, orig: new Rectangle(0, 0, TILE_SIZE, TILE_SIZE), trim: new Rectangle(x0, y0, w, h) })));
    }
    return piece;
  };
}

/** One wall type's piece at a vertex: its priority, its mask, and the arms (same bits) on whose side it is cut off. */
export type VertexPart = [priority: number, mask: number, cut: number];

/** The 4 edges meeting at vertex (x, y), in mask bit order N E S W. */
export const vertexEdges = (x: number, y: number): EdgeCoord[] => [
  { cell: [x, y - 1], side: "Left" },
  { cell: [x, y], side: "Top" },
  { cell: [x, y], side: "Left" },
  { cell: [x - 1, y], side: "Top" },
];

/** The two vertices an edge joins; a corner is its own vertex, twice. */
export const edgeVertices = ({ cell: [x, y], side }: EdgeCoord): [number, number][] =>
  side === "Top" ? [[x, y], [x + 1, y]] : side === "Left" ? [[x, y], [x, y + 1]] : [[x, y], [x, y]];

/**
 * Sprites for a vertex from the walls on its edges (N E S W), which of them hold a
 * door, and its corner piece, bottom to top. A corner piece of a type with no edges here draws the
 * single sprite (mask 0). A straight wall is cut off where a door starts, as it
 * fills its whole tile; where walls meet at an angle the piece stays whole. Windows
 * lie on the wall and change nothing here (design/openings.md).
 */
export function vertexParts(walls: (EdgeWall | null)[], doors: boolean[], corner: EdgeWall | null, priority: Map<number, number>): VertexPart[] {
  const masks = new Map<number, number>();
  walls.forEach((w, bit) => {
    const p = w ? priority.get(w.ty) : undefined;
    // A wall with a door has no arm here.
    if (p !== undefined) masks.set(p, (masks.get(p) ?? 0) | (doors[bit] ? 0 : 1 << bit));
  });
  const p = corner ? priority.get(corner.ty) : undefined;
  if (p !== undefined && !masks.has(p)) masks.set(p, 0);
  const [n, e, s, w] = walls;
  let cut = 0;
  if (!n && !s) cut = (doors[1] ? 2 : 0) | (doors[3] ? 8 : 0);
  if (!e && !w) cut = (doors[0] ? 1 : 0) | (doors[2] ? 4 : 0);
  // Cut on both sides: two doors touch, with nothing between.
  if (cut === 10 || cut === 5) return [];
  return [...masks].sort((a, b) => a[0] - b[0]).map(([p, mask]) => [p, mask, cut]);
}

/** Placeholder wall atlas in a flat color: 8 px thick arms, a square single piece. */
export function placeholderWallAtlas(color: number): Texture {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = COLS * TILE_SIZE;
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = `#${color.toString(16).padStart(6, "0")}`;
  const c = TILE_SIZE / 2;
  const h = 4; // half thickness
  for (let mask = 0; mask < 16; mask++) {
    const [x, y] = maskOrigin(mask);
    ctx.fillRect(x + c - h, y + c - h, 2 * h, 2 * h);
    if (mask & 1) ctx.fillRect(x + c - h, y, 2 * h, c);
    if (mask & 2) ctx.fillRect(x + c, y + c - h, c, 2 * h);
    if (mask & 4) ctx.fillRect(x + c - h, y + c, 2 * h, c);
    if (mask & 8) ctx.fillRect(x, y + c - h, c, 2 * h);
  }
  return Texture.from(canvas, true);
}

// Editing geometry. Vertices are integer grid points; positions are in tile units.

/** The edge joining two neighbouring vertices. */
export function edgeBetween([ax, ay]: [number, number], [bx, by]: [number, number]): EdgeCoord {
  return ay === by ? { cell: [Math.min(ax, bx), ay], side: "Top" } : { cell: [ax, Math.min(ay, by)], side: "Left" };
}

export const edgeKey = ({ cell: [x, y], side }: EdgeCoord) => `${x},${y},${side}`;

/** Edges along grid lines from vertex `a` to `b`, stepping on the axis with the larger distance left. */
export function vertexPath(a: [number, number], b: [number, number]): EdgeCoord[] {
  const edges: EdgeCoord[] = [];
  let [x, y] = a;
  while (x !== b[0] || y !== b[1]) {
    const from: [number, number] = [x, y];
    if (Math.abs(b[0] - x) >= Math.abs(b[1] - y)) x += Math.sign(b[0] - x);
    else y += Math.sign(b[1] - y);
    edges.push(edgeBetween(from, [x, y]));
  }
  return edges;
}

/** Edges of the rectangle with corners at vertices `a` and `b` (a line if they share a row or column). */
export function rectOutline(a: [number, number], b: [number, number]): EdgeCoord[] {
  const [x0, x1] = [Math.min(a[0], b[0]), Math.max(a[0], b[0])];
  const [y0, y1] = [Math.min(a[1], b[1]), Math.max(a[1], b[1])];
  const edges = new Map<string, EdgeCoord>();
  for (const [p, q] of [
    [[x0, y0], [x1, y0]],
    [[x0, y1], [x1, y1]],
    [[x0, y0], [x0, y1]],
    [[x1, y0], [x1, y1]],
  ] as [number, number][][])
    for (const e of vertexPath(p as [number, number], q as [number, number])) edges.set(edgeKey(e), e);
  return [...edges.values()];
}

/** The edge closest to a position. */
export function nearestEdge(px: number, py: number): EdgeCoord {
  const x = Math.floor(px);
  const y = Math.floor(py);
  const fx = px - x;
  const fy = py - y;
  const d = Math.min(fy, 1 - fy, fx, 1 - fx);
  if (d === fy) return { cell: [x, y], side: "Top" };
  if (d === 1 - fy) return { cell: [x, y + 1], side: "Top" };
  if (d === fx) return { cell: [x, y], side: "Left" };
  return { cell: [x + 1, y], side: "Left" };
}

/** Every wall piece touching cell (x, y): its 4 edges and 4 corners. A rectangle erase that starts on a wall removes these. */
export const cellPieces = (x: number, y: number): EdgeCoord[] => [
  { cell: [x, y], side: "Top" },
  { cell: [x, y + 1], side: "Top" },
  { cell: [x, y], side: "Left" },
  { cell: [x + 1, y], side: "Left" },
  { cell: [x, y], side: "Corner" },
  { cell: [x + 1, y], side: "Corner" },
  { cell: [x, y + 1], side: "Corner" },
  { cell: [x + 1, y + 1], side: "Corner" },
];

/** How close (in tiles) the pointer must be to a wall or single for the eraser to take just that piece.
 * A quarter tile: the placeholder wall is 1/4 tile thick, so this covers it with some slack. */
export const WALL_HIT = 0.25;

/**
 * The wall piece under a position, if any: a single within `tol` of its corner first,
 * else the nearest edge wall within `tol` of its segment.
 */
export function wallAt(get: (e: EdgeCoord) => EdgeWall | null, px: number, py: number, tol = WALL_HIT): EdgeCoord | null {
  const vx = Math.round(px);
  const vy = Math.round(py);
  const corner: EdgeCoord = { cell: [vx, vy], side: "Corner" };
  if (Math.hypot(px - vx, py - vy) <= tol && get(corner)) return corner;
  // The cell's 4 edges and the 4 edges at the nearest vertex cover every edge within tol.
  const x = Math.floor(px);
  const y = Math.floor(py);
  const candidates = [...cellPieces(x, y).slice(0, 4), ...vertexEdges(vx, vy)];
  let best: EdgeCoord | null = null;
  let bestD = tol;
  for (const e of candidates) {
    const [[ax, ay], [bx, by]] = edgeVertices(e);
    const d = Math.hypot(px - Math.min(Math.max(px, ax), bx), py - Math.min(Math.max(py, ay), by));
    if (d <= bestD && get(e)) [best, bestD] = [e, d];
  }
  return best;
}

/** Positions from `a` to `b` (inclusive of `b`) at most `step` tiles apart, so fast drags miss nothing. */
export function* samplePath([ax, ay]: [number, number], [bx, by]: [number, number], step = 0.1) {
  const n = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) / step));
  for (let i = 1; i <= n; i++) yield [ax + ((bx - ax) * i) / n, ay + ((by - ay) * i) / n] as [number, number];
}

/**
 * Wall pieces joined to `start` through shared vertices (edges and singles alike), within `bounds`
 * (cells, inclusive; the view). The bucket eraser removes these.
 */
export function connectedWalls(
  get: (e: EdgeCoord) => EdgeWall | null,
  start: EdgeCoord,
  b: { x0: number; y0: number; x1: number; y1: number },
): EdgeCoord[] {
  const found = new Map<string, EdgeCoord>([[edgeKey(start), start]]);
  const stack = [start];
  while (stack.length) {
    for (const [vx, vy] of edgeVertices(stack.pop()!)) {
      if (vx < b.x0 || vx > b.x1 + 1 || vy < b.y0 || vy > b.y1 + 1) continue;
      for (const e of [...vertexEdges(vx, vy), { cell: [vx, vy], side: "Corner" } as EdgeCoord]) {
        const key = edgeKey(e);
        if (!found.has(key) && get(e)) {
          found.set(key, e);
          stack.push(e);
        }
      }
    }
  }
  return [...found.values()];
}
