// PCs and NPCs of the open map, and their edits (design/tokens.md).
import { api } from "./api";
import type { MapMirror } from "./mirror";
import type { Character, CharacterId } from "./types";

/** Ring colors, given in turn. */
const COLORS = [0x7fbfff, 0x8fdc97, 0xf2c063, 0xf08080, 0xc79bf2, 0x6fd6d0, 0xf29bc8, 0xb9bec9];

export const characterName = (c: Pick<Character, "name" | "kind">) => c.name || (c.kind === "Pc" ? "Unnamed PC" : "Unnamed NPC");

const nextId = (mirror: MapMirror): CharacterId => mirror.characters.reduce((n, c) => Math.max(n, c.id), 0) + 1;

export function newCharacter(mirror: MapMirror, kind: Character["kind"]): Character {
  const id = nextId(mirror);
  return { id, name: "", kind, role: "", picture: null, color: COLORS[(id - 1) % COLORS.length], size: 1, at: null, hidden: false, description: "", notes: "", light: null, particles: null };
}

/** The same character again, beside it if it is on the map; "Zumbi" makes "Zumbi 2", then "Zumbi 3". */
export function copyOf(mirror: MapMirror, c: Character): Character {
  const split = (name: string) => /^(.*?)(?: (\d+))?$/.exec(name)!;
  const base = split(c.name)[1];
  const taken = mirror.characters.map((o) => split(o.name)).filter((m) => m[1] === base);
  const number = Math.max(1, ...taken.map((m) => Number(m[2] ?? 1))) + 1;
  return { ...c, id: nextId(mirror), name: base && `${base} ${number}`, at: c.at && [c.at[0] + Math.max(1, c.size), c.at[1]] };
}

/** Adds, changes or deletes one; shown at once and put back if Rust refuses. */
export function setCharacter(mirror: MapMirror, old: Character | null, next: Character | null): Promise<unknown> {
  const id = (next ?? old)!.id;
  mirror.setCharacter(id, next);
  return api.apply({ type: "EditCharacter", old, new: next }).catch((e) => {
    mirror.setCharacter(id, old);
    throw e;
  });
}

export function editCharacter(mirror: MapMirror, id: CharacterId, change: Partial<Character>): Promise<unknown> {
  const old = mirror.character(id);
  return old ? setCharacter(mirror, old, { ...old, ...change }) : Promise.resolve();
}

/** Where a token's center goes: large ones cover whole cells, small ones a quarter of one. */
export function snapToken(size: number, [x, y]: [number, number]): [number, number] {
  const axis = (v: number) => (size < 1 ? (Math.floor(v / size) + 0.5) * size : size % 2 ? Math.floor(v) + 0.5 : Math.round(v));
  return [axis(x), axis(y)];
}
