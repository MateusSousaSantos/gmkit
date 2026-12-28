// Grass slots (design/grass.md, Placement): where each slot's tuft stands, which slots a brush
// fills. Everything but the type is worked out from the slot.
import { slotNoise } from "./slots";
import { CHUNK_SIZE } from "./types";
import type { PlantTypeId, SlotCoord } from "./types";

/** Slots along one side of a tile. */
export const SLOTS_PER_TILE = 4;
/** Slots along one side of a chunk. */
export const SLOT_SIDE = CHUNK_SIZE * SLOTS_PER_TILE;
/** Tile pixels per slot. */
const SLOT_PX = 32 / SLOTS_PER_TILE;
/** Share of the brush radius over which its edge thins out. */
const EDGE = 0.35;
/** Slots over which a mixed brush changes its favorite type. */
const GROVE = 12;
const { hash, noise, favorite } = slotNoise(0x67726173);

/** The base of a slot's tuft, world px (whole art pixels, always inside the slot). */
export const tuftX = (i: number, j: number) => Math.floor((i + hash(i, j, 1)) * SLOT_PX);
export const tuftY = (i: number, j: number) => Math.floor((j + hash(i, j, 2)) * SLOT_PX);
/** 0–1: which of the type's drawings the tuft uses, and where in its sway it is. */
export const tuftLook = (i: number, j: number) => hash(i, j, 3);
export const tuftPhase = (i: number, j: number) => hash(i, j, 4);

/** 0–1: a slot fills when the brush density is above it. Soft noise makes low densities clump. */
function rank(i: number, j: number) {
  const clump = Math.min(1, Math.max(0, (noise(i / 7, j / 7, 6) - 0.5) * 1.6 + 0.5));
  return 0.65 * hash(i, j, 5) + 0.35 * clump;
}

/** Slots with their tuft within `radius` tiles of (x, y). `density` null = all of them (erasing). */
export function brushSlots([x, y]: [number, number], radius: number, density: number | null): SlotCoord[] {
  const out: SlotCoord[] = [];
  const s = SLOTS_PER_TILE;
  for (let j = Math.floor((y - radius) * s); j <= Math.floor((y + radius) * s); j++)
    for (let i = Math.floor((x - radius) * s); i <= Math.floor((x + radius) * s); i++) {
      const d = Math.hypot(tuftX(i, j) / 32 - x, tuftY(i, j) / 32 - y) / radius;
      if (d > 1) continue;
      if (density === null || rank(i, j) < density * Math.min(1, (1 - d) / EDGE)) out.push([i, j]);
    }
  return out;
}

/** The type a brush mixing several puts in a slot. */
export const tuftType = (i: number, j: number, types: PlantTypeId[]) => favorite(i, j, types, GROVE);

/** Points from `a` (exclusive) to `b` (inclusive), close enough for a brush of `radius` to leave no gaps. */
export function dabs(a: [number, number], b: [number, number], radius: number): [number, number][] {
  const n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / (radius * 0.3)));
  return Array.from({ length: n }, (_, k) => {
    const t = (k + 1) / n;
    return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
  });
}

/** Slots of one tile. */
export const tileSlots = (x: number, y: number): SlotCoord[] =>
  Array.from({ length: SLOTS_PER_TILE ** 2 }, (_, k) => [x * SLOTS_PER_TILE + (k % SLOTS_PER_TILE), y * SLOTS_PER_TILE + Math.floor(k / SLOTS_PER_TILE)]);
