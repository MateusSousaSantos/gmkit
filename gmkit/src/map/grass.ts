// Grass slots (design/grass.md, Placement): where each slot's tuft stands, which slots a brush
// fills, and the saved text of a chunk. Everything but the type is worked out from the slot.
import { CHUNK_SIZE } from "./types";
import type { SlotCoord } from "./types";

/** Slots along one side of a tile. */
export const SLOTS_PER_TILE = 4;
/** Slots along one side of a chunk. */
export const SLOT_SIDE = CHUNK_SIZE * SLOTS_PER_TILE;
/** Tile pixels per slot. */
const SLOT_PX = 32 / SLOTS_PER_TILE;
/** Share of the brush radius over which its edge thins out. */
const EDGE = 0.35;
/** Fixed, not the map's seed: rerolling it must not move painted grass. */
const SEED = 0x67726173;

const fmix = (h: number) => {
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return (h ^ (h >>> 16)) >>> 0;
};
/** 0–1 from a slot; `salt` picks an independent value. */
const hash = (i: number, j: number, salt: number) => fmix(fmix(fmix((SEED + salt) ^ 0x9e3779b9) ^ i) ^ j) / 2 ** 32;

function noise(x: number, y: number, salt: number) {
  const [i, j] = [Math.floor(x), Math.floor(y)];
  const [f, g] = [x - i, y - j];
  const [u, v] = [f * f * (3 - 2 * f), g * g * (3 - 2 * g)];
  const mix = (a: number, b: number, t: number) => a + (b - a) * t;
  return mix(mix(hash(i, j, salt), hash(i + 1, j, salt), u), mix(hash(i, j + 1, salt), hash(i + 1, j + 1, salt), u), v);
}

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

/** A chunk's slots from its saved text: a letter per run (`.` empty, A–Z, a–z), then its length (`GrassChunk` in map.rs). */
export function decodeGrass(text: string): Uint8Array {
  const out = new Uint8Array(SLOT_SIDE * SLOT_SIDE);
  let at = 0;
  for (const [, letter, run] of text.matchAll(/([.A-Za-z])(\d*)/g)) {
    const c = letter.charCodeAt(0);
    const id = letter === "." ? 0 : c >= 97 ? c - 97 + 27 : c - 65 + 1;
    const n = Number(run || 1);
    out.fill(id, at, at + n);
    at += n;
  }
  return out;
}
