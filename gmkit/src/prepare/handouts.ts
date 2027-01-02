// Handouts of the open map: files the GM can hand to players, and what links to them (design/prepare.md, Handouts).
import { open } from "@tauri-apps/plugin-dialog";
import { api } from "../map/api";
import type { MapMirror } from "../map/mirror";
import type { Area, AreaId, Handout, MapObject, ObjectId, Point } from "../map/types";
import { NEW_POINT, editArea, editObject } from "./edits";

const IMAGES = ["png", "jpg", "jpeg", "webp", "gif"];
const AUDIO = ["mp3", "ogg", "wav", "m4a", "flac", "opus"];
/** File types a handout can be (maps.rs, HANDOUT_TYPES). */
const FILTERS = [
  { name: "Images, audio and PDF", extensions: [...IMAGES, ...AUDIO, "pdf"] },
  { name: "Images", extensions: IMAGES },
  { name: "Audio", extensions: AUDIO },
  { name: "PDF", extensions: ["pdf"] },
];

export type HandoutKind = "image" | "audio" | "pdf";

export function kindOf(file: string): HandoutKind {
  const ext = file.slice(file.lastIndexOf(".") + 1).toLowerCase();
  return IMAGES.includes(ext) ? "image" : AUDIO.includes(ext) ? "audio" : "pdf";
}

const stem = (file: string) => file.slice(0, file.lastIndexOf("."));

/** What a linked file is called; its file name if it isn't in the list. */
export const handoutName = (mirror: MapMirror, file: string) => mirror.handouts.find((h) => h.file === file)?.name ?? stem(file);

/** Copies picked files in; resolves to them, named after their files. */
export async function pickFiles(copy: (path: string) => Promise<string>): Promise<Handout[]> {
  const paths = await open({ multiple: true, filters: FILTERS });
  const files: string[] = [];
  // One at a time: two files of one name must not take the same free name.
  for (const path of paths ?? []) files.push(await copy(path));
  return files.map((file) => ({ file, name: stem(file) }));
}

/** Copies picked files into the map and lists them; resolves to their file names. */
export async function pickHandouts(): Promise<string[]> {
  const added = await pickFiles(api.importHandout);
  if (added.length) await api.apply({ type: "Batch", commands: added.map((h) => ({ type: "EditHandout", old: null, new: h })) });
  return added.map((h) => h.file);
}

export const renameHandout = (h: Handout, name: string) => api.apply({ type: "EditHandout", old: h, new: { ...h, name } });

/** Takes it off the list and everything it is linked to, in one undo step. */
export const removeHandout = (h: Handout) => api.apply({ type: "EditHandout", old: h, new: null });

/** `files` after the ones already there. */
export const withFiles = (there: string[], files: string[]) => [...there, ...files.filter((f) => !there.includes(f))];

/** Links files to a prop or place; a prop without a description becomes a point of interest. */
export const linkObject = (mirror: MapMirror, id: ObjectId, files: string[], blank: Point = NEW_POINT) =>
  editObject(mirror, id, (o) => {
    const point = o.point ?? blank;
    return { ...o, point: { ...point, handouts: withFiles(point.handouts, files) } };
  });

export const linkArea = (mirror: MapMirror, id: AreaId, files: string[]) => editArea(mirror, id, (a) => ({ ...a, scene: { ...a.scene, handouts: withFiles(a.scene.handouts, files) } }));

/** Where a file is linked: an area, or a point with the tool that gives it (`null` = the place itself). */
export type HandoutLink = { area: Area } | { object: MapObject; tool: number | null };

/** Every handout by name, with its links. A file that is linked but not listed counts too. */
export function handoutList(mirror: MapMirror): { handout: Handout; links: HandoutLink[] }[] {
  const links = new Map<string, HandoutLink[]>(mirror.handouts.map((h) => [h.file, []]));
  const add = (file: string, link: HandoutLink) => links.set(file, [...(links.get(file) ?? []), link]);
  for (const area of mirror.areas) for (const f of area.scene.handouts) add(f, { area });
  const objects = mirror.allObjects().map(({ object }) => object);
  for (const object of objects.sort((a, b) => (a.point?.number ?? 0) - (b.point?.number ?? 0))) {
    for (const f of object.point?.handouts ?? []) add(f, { object, tool: null });
    object.point?.tools.forEach((t, tool) => t.files.forEach((f) => add(f, { object, tool })));
  }
  return [...links].map(([file, links]) => ({ handout: { file, name: handoutName(mirror, file) }, links })).sort((a, b) => a.handout.name.localeCompare(b.handout.name, undefined, { numeric: true }));
}
