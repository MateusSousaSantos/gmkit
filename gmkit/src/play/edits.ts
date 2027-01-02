// What the GM changes at the table (design/play.md). Each is one undo step.
import { api } from "../map/api";
import { snapToken } from "../map/characters";
import type { MapMirror } from "../map/mirror";
import type { AreaId, Character, CharacterId, Command, MapObject } from "../map/types";

/** Whether an object's light or effect is on; undefined if it has neither. */
export const isLit = (o: MapObject) => (o.light || o.particles ? !!(o.light?.on || o.particles?.on) : undefined);

/** A lamp's light and its flame go together. */
export const switched = (o: MapObject, on: boolean): MapObject => ({ ...o, light: o.light && { ...o.light, on }, particles: o.particles && { ...o.particles, on } });

/** The lamps standing in an area or its rooms. Hidden ones are the GM's secret, and stay as they are. */
export function lampsIn(mirror: MapMirror, area: AreaId) {
  const inside = new Set([area, ...mirror.roomsOf(area).map((r) => r.id)]);
  return mirror.allObjects().filter(({ object: o }) => {
    const at = o.light && !o.hidden ? mirror.areaAt(Math.floor(o.pos[0]), Math.floor(o.pos[1])) : null;
    return at !== null && inside.has(at);
  });
}

export function switchLamps(lamps: ReturnType<typeof lampsIn>, on: boolean): Promise<unknown> {
  const commands = lamps.filter(({ object }) => isLit(object) !== on).map(({ layer, object }): Command => ({ type: "EditObject", layer: layer.id, index: 0, old: object, new: switched(object, on) }));
  return commands.length ? api.apply({ type: "Batch", commands }) : Promise.resolve();
}

/** Changes several characters at once; `null` leaves one as it is. */
export function editTokens(mirror: MapMirror, ids: CharacterId[], change: (c: Character) => Partial<Character> | null): Promise<unknown> {
  return mirror.saveCharacters(
    ids.flatMap((id) => {
      const old = mirror.character(id);
      const by = old && change(old);
      return old && by ? [{ old, new: { ...old, ...by } }] : [];
    }),
  );
}

/** One cell in a direction. */
export const step = (mirror: MapMirror, ids: CharacterId[], [dx, dy]: [number, number], snap: boolean) =>
  editTokens(mirror, ids, ({ at, size }) => {
    if (!at) return null;
    const to: [number, number] = [at[0] + dx, at[1] + dy];
    return { at: snap ? snapToken(size, to) : to };
  });
