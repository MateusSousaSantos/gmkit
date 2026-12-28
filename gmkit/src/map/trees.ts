// Trees (design/trees.md, Placement): at most one per cell. Where it stands in the cell and how it
// looks is worked out from the cell; the brush keeps trees apart by the room each type needs.
import { slotNoise } from "./slots";
import type { TileCoord, PlantTypeId } from "./types";

const { hash, favorite } = slotNoise(0x74726565);
/** Distance between trees, as a share of the room their types keep: at density 0 and 1. */
const LOOSE = 1.5;
const TIGHT = 0.6;
/** Tiles over which a mixed brush changes its favorite type. */
const GROVE = 6;

/** The trunk of a cell's tree, world px (whole art pixels, always inside the cell). */
export const treeX = (x: number, y: number) => Math.floor((x + hash(x, y, 1)) * 32);
export const treeY = (x: number, y: number) => Math.floor((y + hash(x, y, 2)) * 32);
/** 0–1: which of the type's drawings it uses, and its place in the sway and among the shades. */
export const treeLook = (x: number, y: number) => hash(x, y, 3);
export const treePhase = (x: number, y: number) => hash(x, y, 4);

/** Cells whose trunk is (or would be) within `radius` tiles of (x, y). */
export function trunksIn([x, y]: [number, number], radius: number): TileCoord[] {
  const out: TileCoord[] = [];
  for (let j = Math.floor(y - radius); j <= Math.floor(y + radius); j++)
    for (let i = Math.floor(x - radius); i <= Math.floor(x + radius); i++)
      if (Math.hypot(treeX(i, j) / 32 - x, treeY(i, j) / 32 - y) <= radius) out.push([i, j]);
  return out;
}

/**
 * Plants the free cells under a dab, in a fixed random order, each only if no tree stands too close.
 * `tried` holds the cells already decided in this stroke: trees are only added, so a refused cell stays refused.
 * `rooms`: the space each of the layer's types keeps; `at` and `plant` read and write the map.
 */
export function plantTrees(
  center: [number, number],
  radius: number,
  density: number,
  types: PlantTypeId[],
  tried: Set<string>,
  rooms: Map<PlantTypeId, number>,
  at: (cell: TileCoord) => PlantTypeId,
  plant: (cell: TileCoord, id: PlantTypeId) => void,
) {
  if (!types.length) return;
  const share = LOOSE + (TIGHT - LOOSE) * density;
  const widest = Math.max(...rooms.values());
  const cells = trunksIn(center, radius).filter(([x, y]) => !tried.has(`${x},${y}`));
  cells.sort((a, b) => hash(a[0], a[1], 5) - hash(b[0], b[1], 5));
  for (const [x, y] of cells) {
    tried.add(`${x},${y}`);
    if (at([x, y])) continue;
    const type = favorite(x, y, types, GROVE, edge);
    if (hasRoom(x, y, rooms.get(type) ?? 0)) plant([x, y], type);
  }

  /** Wide trees get a small edge, so undergrowth, which fits anywhere, doesn't crowd them out. */
  function edge(id: PlantTypeId) {
    return (0.14 * (rooms.get(id) ?? 0)) / widest;
  }

  function hasRoom(x: number, y: number, space: number) {
    const reach = Math.ceil((space + widest) * share);
    for (let j = y - reach; j <= y + reach; j++)
      for (let i = x - reach; i <= x + reach; i++) {
        const other = at([i, j]);
        if (other && Math.hypot(treeX(i, j) - treeX(x, y), treeY(i, j) - treeY(x, y)) < (space + (rooms.get(other) ?? 0)) * share * 32) return false;
      }
    return true;
  }
}
