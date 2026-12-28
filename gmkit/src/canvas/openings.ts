// Doors and windows in edge walls (design/openings.md): where their leaves are drawn, and how the
// pointer finds, opens and turns them. Positions are in tile units unless a name says px.

import { Rectangle, Texture } from "pixi.js";
import type { EdgeCoord, EdgeWall, Opening, OpeningType } from "../map/types";
import { MAX_OPEN } from "../map/types";
import { TILE_SIZE } from "./dualgrid";
import { WALL_HIT, cellPieces, edgeVertices } from "./walls";

type Point = [number, number];
type Motion = OpeningType["motion"];

/** How far a sliding leaf travels: a little of it stays in sight. */
const SLIDE = 1 - 0.0625;
/** Doors open in steps of this many degrees. */
const STEP = 15;
/** How close the pointer must be to a wall to put a door or window in it: anywhere in the cell beside it. */
const PLACE_REACH = 0.5;

/** One type's sprites: its row of the sheet. Windows have no leaf. */
export interface OpeningTextures {
  frame: Texture;
  /** The leaf without the `hidden` share (0 to 1) at its hinges, which is inside the wall. */
  leaf?(hidden: number): Texture;
}

/** Cuts row `row` out of a sheet of 32×32 cells: the frame, then the shut leaf (hinges at its left). */
export function sliceOpening(sheet: Texture, row: number): OpeningTextures {
  const cut = (col: number, from: number) =>
    new Texture({ source: sheet.source, frame: new Rectangle(col * TILE_SIZE + from, row * TILE_SIZE, TILE_SIZE - from, TILE_SIZE) });
  const cuts = new Map<number, Texture>();
  const leaf = (hidden: number) => {
    const px = Math.round(hidden * TILE_SIZE);
    if (!cuts.has(px)) cuts.set(px, cut(1, px));
    return cuts.get(px)!;
  };
  return { frame: cut(0, 0), leaf: sheet.width >= 2 * TILE_SIZE ? leaf : undefined };
}

/** Placeholder sheet in a flat color: a frame around a dark sill, and a leaf unless it is a window. */
export function placeholderOpening(color: number, motion: Motion): Texture {
  const canvas = document.createElement("canvas");
  canvas.width = (motion === "fixed" ? 1 : 2) * TILE_SIZE;
  canvas.height = TILE_SIZE;
  const ctx = canvas.getContext("2d")!;
  const css = `#${color.toString(16).padStart(6, "0")}`;
  const mid = TILE_SIZE / 2;
  ctx.fillStyle = css;
  ctx.fillRect(0, mid - 4, TILE_SIZE, 8);
  ctx.fillStyle = motion === "fixed" ? "#a8d8e8" : "#2a2d33";
  ctx.fillRect(2, mid - 2, TILE_SIZE - 4, 4);
  ctx.fillStyle = css;
  if (motion !== "fixed") ctx.fillRect(TILE_SIZE, mid - 2, (motion === "double" ? 0.5 : 1) * TILE_SIZE, 4);
  return Texture.from(canvas, true);
}

/** Unit vectors of an edge: along it from its start, and across it to the cell that owns it. */
const axes = (side: EdgeCoord["side"]): { along: Point; inward: Point } =>
  side === "Left" ? { along: [0, 1], inward: [1, 0] } : { along: [1, 0], inward: [0, 1] };

/** World point `s` along the edge from its start and `d` toward the owning cell. */
function edgePoint({ cell: [x, y], side }: EdgeCoord, s: number, d = 0): Point {
  const { along, inward } = axes(side);
  return [x + along[0] * s + inward[0] * d, y + along[1] * s + inward[1] * d];
}

/** A pointer position as distance along the edge and toward the owning cell. */
function onEdge({ cell: [x, y], side }: EdgeCoord, [px, py]: Point): Point {
  const { along, inward } = axes(side);
  return [(px - x) * along[0] + (py - y) * along[1], (px - x) * inward[0] + (py - y) * inward[1]];
}

/** The edge's middle, and its angle in radians: where the frame sprite goes. */
export const framePlace = (edge: EdgeCoord) => ({ pos: edgePoint(edge, 0.5), angle: edge.side === "Left" ? Math.PI / 2 : 0 });

/** Where a leaf stands: its hinged end, its other end, its angle in radians, and the share of it inside the wall. */
export interface Leaf {
  hinge: Point;
  tip: Point;
  angle: number;
  hidden: number;
}

/** The leaves of a door as they stand; none for a window. */
export function leaves(edge: EdgeCoord, o: Opening, motion: Motion): Leaf[] {
  const leaf = (end: boolean, len: number, degrees: number, hidden = 0): Leaf => {
    const [s, dir] = end ? [1, -1] : [0, 1];
    const a = (degrees * Math.PI) / 180;
    const hinge = edgePoint(edge, s);
    const tip = edgePoint(edge, s + dir * Math.cos(a) * (len - hidden), (o.outward ? -1 : 1) * Math.sin(a) * len);
    return { hinge, tip, angle: Math.atan2(tip[1] - hinge[1], tip[0] - hinge[0]), hidden };
  };
  switch (motion) {
    case "fixed":
      return [];
    case "swing":
      return [leaf(o.hinge_end, 1, o.open)];
    case "double":
      return [leaf(false, 0.5, o.open), leaf(true, 0.5, o.open)];
    case "slide":
      return [leaf(o.hinge_end, 1, 0, (SLIDE * o.open) / MAX_OPEN)];
  }
}

/** A new, shut door or window under the pointer: hinged at the near end, opening to the pointer's side. */
export function newOpening(edge: EdgeCoord, type: OpeningType, at: Point): Opening {
  const [s, d] = onEdge(edge, at);
  const turns = type.motion === "swing" || type.motion === "double";
  return {
    ty: type.id,
    hinge_end: (type.motion === "swing" || type.motion === "slide") && s > 0.5,
    outward: turns && d < 0,
    open: 0,
  };
}

const step = (degrees: number) => Math.min(MAX_OPEN, Math.max(0, Math.round(degrees / STEP) * STEP));

/**
 * The door `o` with its leaf dragged from `from` to `to`. A hinged leaf points at the pointer, to whichever
 * side that is; a sliding one follows it, and a shut one may slide either way.
 */
export function dragOpening(edge: EdgeCoord, o: Opening, motion: Motion, from: Point, to: Point): Opening {
  const [s, d] = onEdge(edge, to);
  if (motion === "slide") {
    const moved = onEdge(edge, from)[0] - s; // toward the start
    const hinge_end = o.open === 0 && moved !== 0 ? moved < 0 : o.hinge_end;
    return { ...o, hinge_end, open: step(o.open + ((hinge_end ? -moved : moved) / SLIDE) * MAX_OPEN) };
  }
  if (motion === "fixed") return o;
  // Of two leaves, the one that was grabbed.
  const end = motion === "double" ? onEdge(edge, from)[0] > 0.5 : o.hinge_end;
  const reach = end ? 1 - s : s;
  const open = step((Math.atan2(Math.abs(d), reach) * 180) / Math.PI);
  return { ...o, outward: open > 0 ? d < 0 : o.outward, open };
}

const distance = ([px, py]: Point, [ax, ay]: Point, [bx, by]: Point) => {
  const [ex, ey] = [bx - ax, by - ay];
  const t = Math.min(1, Math.max(0, ((px - ax) * ex + (py - ay) * ey) / (ex * ex + ey * ey || 1)));
  return Math.hypot(px - ax - ex * t, py - ay - ey * t);
};

type GetWall = (e: EdgeCoord) => EdgeWall | null;
/** An edge and the wall with a door or window in it. */
export interface OpeningHit {
  edge: EdgeCoord;
  wall: EdgeWall & { opening: Opening };
}

/** The door or window under a position: near its edge, or near a leaf standing open. */
export function openingAt(get: GetWall, motionOf: (ty: number) => Motion | undefined, at: Point): OpeningHit | null {
  const [x, y] = [Math.floor(at[0]), Math.floor(at[1])];
  let best: OpeningHit | null = null;
  let bestD = WALL_HIT;
  // An open leaf reaches at most a tile from its edge.
  for (let cy = y - 1; cy <= y + 2; cy++)
    for (let cx = x - 1; cx <= x + 2; cx++)
      for (const side of ["Top", "Left"] as const) {
        const edge: EdgeCoord = { cell: [cx, cy], side };
        const wall = get(edge);
        const motion = wall?.opening && motionOf(wall.opening.ty);
        if (!wall?.opening || !motion) continue;
        const [a, b] = edgeVertices(edge);
        const d = Math.min(distance(at, a, b), ...leaves(edge, wall.opening, motion).map((l) => distance(at, l.hinge, l.tip)));
        if (d <= bestD) [best, bestD] = [{ edge, wall: { ...wall, opening: wall.opening } }, d];
      }
  return best;
}

/** The walled edge of the cell under a position nearest to it: where a door or window would go. */
export function wallEdgeAt(get: GetWall, at: Point): EdgeCoord | null {
  let best: EdgeCoord | null = null;
  let bestD = PLACE_REACH;
  for (const edge of cellPieces(Math.floor(at[0]), Math.floor(at[1])).slice(0, 4)) {
    const [a, b] = edgeVertices(edge);
    const d = distance(at, a, b);
    if (d <= bestD && get(edge)) [best, bestD] = [edge, d];
  }
  return best;
}
