// Shared by painted grass and trees (design/plants.md): fixed random values per
// slot, how a brush of several types chooses, and the saved text of a chunk's slots.

import type { PlantTypeId } from "./types";

const fmix = (h: number) => {
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return (h ^ (h >>> 16)) >>> 0;
};

/** Random values for one kind of slot. The seed is fixed, not the map's: rerolling that must not move what is painted. */
export function slotNoise(seed: number) {
  /** 0–1 from a slot; `salt` picks an independent value. */
  const hash = (i: number, j: number, salt: number) => fmix(fmix(fmix((seed + salt) ^ 0x9e3779b9) ^ i) ^ j) / 2 ** 32;
  /** 0–1, changing softly between whole numbers. */
  const noise = (x: number, y: number, salt: number) => {
    const [i, j] = [Math.floor(x), Math.floor(y)];
    const [f, g] = [x - i, y - j];
    const [u, v] = [f * f * (3 - 2 * f), g * g * (3 - 2 * g)];
    const mix = (a: number, b: number, t: number) => a + (b - a) * t;
    return mix(mix(hash(i, j, salt), hash(i + 1, j, salt), u), mix(hash(i, j + 1, salt), hash(i + 1, j + 1, salt), u), v);
  };
  /** The type a mixed brush prefers in a slot. Soft noise over `grove` slots keeps each type in patches; `edge` favors some types. */
  const favorite = (i: number, j: number, types: PlantTypeId[], grove: number, edge = (_: PlantTypeId) => 0) => {
    const score = (id: PlantTypeId) => 0.62 * hash(i, j, 20 + id) + 0.38 * noise(i / grove, j / grove, 100 + id) + edge(id);
    return types.reduce((a, b) => (score(b) > score(a) ? b : a));
  };
  return { hash, noise, favorite };
}

/** A chunk's `count` slots from its saved text: a letter per run (`.` empty, A–Z, a–z), then its length (`SlotChunk` in map.rs). */
export function decodeSlots(text: string, count: number): Uint8Array {
  const out = new Uint8Array(count);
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
