// Edits of points of interest; all are `EditObject`s, so they undo like any other (design/prepare.md).
import { api } from "../map/api";
import { barePoint } from "../map/mirror";
import type { MapMirror } from "../map/mirror";
import type { Area, AreaId, Command, MapObject, ObjectDraft, ObjectId, Point } from "../map/types";

export const NEW_POINT: Point = { number: 0, summary: "", skills: [], access: [], tools: [], handouts: [], notes: "", area: null };

/** A bare point: an object with only a point part. */
export const POINT_DRAFT: ObjectDraft = { name: null, rotation: 0, scale: 1, hidden: false, sprite: null, light: null, particles: null, point: NEW_POINT, blocks_light: false };

/** Changes an object, shown at once and put back if Rust refuses. */
export function editObject(mirror: MapMirror, id: ObjectId, change: (o: MapObject) => MapObject): Promise<unknown> {
  const layer = mirror.objectLayer(id);
  const old = mirror.object(id);
  if (!layer || !old) return Promise.resolve();
  const next = change(old);
  if (next === old) return Promise.resolve();
  mirror.setObject(layer.id, id, next);
  return api.apply({ type: "EditObject", layer: layer.id, index: 0, old, new: next }).catch((e) => {
    mirror.setObject(layer.id, id, old);
    throw e;
  });
}

export const editPoint = (mirror: MapMirror, id: ObjectId, change: (p: Point) => Point) =>
  editObject(mirror, id, (o) => (o.point ? { ...o, point: change(o.point) } : o));

/** Changes an area, shown at once and put back if Rust refuses. */
export function editArea(mirror: MapMirror, id: AreaId, change: (a: Area) => Area): Promise<unknown> {
  const old = mirror.area(id);
  if (!old) return Promise.resolve();
  const next = change(old);
  mirror.setArea(id, next);
  return api.apply({ type: "EditArea", old, new: next }).catch((e) => {
    mirror.setArea(id, old);
    throw e;
  });
}

/** Renumbers a point; one that already has the number takes the old one. */
export function renumber(mirror: MapMirror, id: ObjectId, number: number): Promise<unknown> {
  const mine = mirror.object(id);
  if (!mine?.point || mine.point.number === number) return Promise.resolve();
  const edit = (old: MapObject, n: number): Command => ({ type: "EditObject", layer: mirror.objectLayer(old.id)!.id, index: 0, old, new: { ...old, point: { ...old.point!, number: n } } });
  const other = mirror.allObjects().find(({ object }) => object.point?.number === number)?.object;
  const commands = [edit(mine, number)];
  if (other) commands.push(edit(other, mine.point.number));
  return api.apply({ type: "Batch", commands });
}

/** Deletes a bare point; a prop only loses its description. */
export function deletePoint(mirror: MapMirror, id: ObjectId): Promise<unknown> {
  const layer = mirror.objectLayer(id);
  const old = mirror.object(id);
  if (!layer || !old) return Promise.resolve();
  return api.apply({ type: "EditObject", layer: layer.id, index: 0, old, new: barePoint(old) ? null : { ...old, point: null } });
}

/** The area a point is listed under: the one the GM put it in, else the one it stands in (design/prepare.md, Points by area). */
export function pointArea(mirror: MapMirror, o: MapObject): AreaId | null {
  const put = o.point?.area;
  if (put != null && mirror.area(put)) return put;
  return mirror.areaAt(Math.floor(o.pos[0]), Math.floor(o.pos[1]));
}

/** Lists a point under an area. Under its own (or `null`) it goes back to following its place on the map. */
export function putInArea(mirror: MapMirror, id: ObjectId, area: AreaId | null): Promise<unknown> {
  const o = mirror.object(id);
  if (!o?.point) return Promise.resolve();
  const next = area === mirror.areaAt(Math.floor(o.pos[0]), Math.floor(o.pos[1])) ? null : area;
  return next === o.point.area ? Promise.resolve() : editPoint(mirror, id, (p) => ({ ...p, area: next }));
}

/** Same turn of colors as Rust gives detected areas (map.rs, AREA_COLORS). */
const AREA_COLORS = [0xe6194b, 0x3cb44b, 0x4363d8, 0xf58231, 0x911eb4, 0x42d4f4, 0xf032e6, 0xbfef45];

/** An area without cells, only to group points; painting cells in Edit mode makes it a real one. */
export const newArea = (mirror: MapMirror): Area => ({
  id: 0, // given by Rust
  name: "New area",
  color: AREA_COLORS[mirror.areas.length % AREA_COLORS.length],
  ambient: { Sky: { share: 0.25 } },
  covered: true,
  weather_inside: false,
  roof: null,
  open: false,
  parent: null,
  scene: { intro: "", mood: "Normal", recap: "", share: "", handouts: [] },
});
