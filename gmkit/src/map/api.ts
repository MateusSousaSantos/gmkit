import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type { MapMirror } from "./mirror";
import type { AreaId, ChunkCoord, Command, Edge, LayerView, LibraryEntry, LibraryId, MapData, Seg, SkillType, SunShadows, TileCoord } from "./types";

/** A map in the maps folder, as the home gallery lists it. */
export interface MapEntry {
  dir: string;
  name: string;
  /** Last save, ms since the Unix epoch. */
  saved: number;
  /** Thumbnail width and height, px. */
  thumb: [number, number] | null;
  /** Painted size in tiles; bigger maps get wider cards. Null for an empty map. */
  size: [number, number] | null;
}

/** Thin wrappers over the Tauri commands in src-tauri/src/lib.rs. */
export const api = {
  apply: (cmd: Command) => (lastEdit = invoke<void>("apply", { cmd })),
  /** Resolves once every edit sent so far was accepted or rejected. */
  settled: () => lastEdit.catch(() => {}),
  undo: () => invoke<void>("undo"),
  redo: () => invoke<void>("redo"),
  setLayerView: (view: LayerView) => invoke<void>("set_layer_view", { view }),
  /** Saves the open map to its folder; resolves to the folder (it follows the map's name). */
  save: () => invoke<string>("save_map"),
  /** Writes the open map's gallery picture; `null` removes it (empty map). */
  saveThumbnail: async (png: Blob | null) => invoke<void>("save_thumbnail", new Uint8Array(png ? await png.arrayBuffer() : [])),
  load: (dir: string) => invoke<void>("load_map", { dir }),
  // Maps folder and home gallery (design/home.md).
  mapsDir: () => invoke<string | null>("maps_dir"),
  setMapsDir: (dir: string) => invoke<void>("set_maps_dir", { dir }),
  listMaps: () => invoke<MapEntry[]>("list_maps"),
  /** Creates and opens a new map; resolves to its folder. */
  newMap: (name: string) => invoke<string>("new_map", { name }),
  readThumbnail: (dir: string) => invoke<ArrayBuffer>("read_thumbnail", { dir }).then((b) => new Blob([b], { type: "image/png" })),
  renameMap: (dir: string, name: string) => invoke<string>("rename_map", { dir, name }),
  /** Moves the map's folder to the OS trash. */
  deleteMap: (dir: string) => invoke<void>("delete_map", { dir }),
  /** The skill list shared by every map (design/prepare.md). */
  skills: () => invoke<SkillType[]>("skills"),
  setSkills: (list: SkillType[]) => invoke<SkillType[]>("set_skills", { list }),
  /** The Compêndio da Ordem, one PDF for all maps (design/prepare.md, Compêndio). */
  hasCompendium: () => invoke<boolean>("has_compendium"),
  setCompendium: (path: string) => invoke<void>("set_compendium", { path }),
  openCompendium: () => invoke<void>("open_compendium"),
  /** Copies an image, audio file or PDF into the open map's folder; resolves to its name there. */
  importHandout: (path: string) => invoke<string>("import_handout", { path }),
  readHandout: (name: string) => invoke<ArrayBuffer>("read_handout", { name }).then((b) => new Blob([b])),
  /** Copies an image into the open map's folder as a token's picture; resolves to its name there (design/tokens.md). */
  importCharacterPicture: (path: string) => invoke<string>("import_character_picture", { path }),
  readCharacterPicture: (name: string) => invoke<ArrayBuffer>("read_character_picture", { name }).then((b) => new Blob([b])),
  /** Shows a PDF handout in the system's reader. */
  openHandout: (name: string) => invoke<void>("open_handout", { name }),
  blockingEdges: (min: ChunkCoord, max: ChunkCoord) => invoke<Edge[]>("blocking_edges", { min, max }),
  lightEdges: (min: ChunkCoord, max: ChunkCoord) => invoke<[ChunkCoord, Seg[]][]>("light_edges", { min, max }),
  sunShadows: (min: ChunkCoord, max: ChunkCoord) => invoke<[ChunkCoord, SunShadows][]>("sun_shadows", { min, max }),
  /** Adds the room enclosed around `cell` to `area`, or a new area; resolves to the area's id. */
  detectArea: (cell: TileCoord, area: AreaId | null) => invoke<AreaId>("detect_area", { cell, area }),
  /** Adds an area per enclosed room not in one yet; resolves to how many. */
  detectRooms: () => invoke<number>("detect_rooms"),
  /** Moves every piece of the area but the largest to a new area; resolves to how many were added. */
  splitArea: (area: AreaId) => invoke<number>("split_area", { area }),
  libraryList: () => invoke<Record<LibraryId, LibraryEntry>>("library_list"),
  /** Library entries, fetched once per session (built-ins can't change while running). */
  library: () => (library ??= invoke<Record<LibraryId, LibraryEntry>>("library_list").catch(() => ({}) as Record<LibraryId, LibraryEntry>)),
  importAtlas: (path: string) => invoke<LibraryId>("library_import", { path, kind: "TerrainAtlas" }),
  importProp: (path: string) => {
    library = undefined; // the list changes: fetch it again next time
    return invoke<LibraryId>("library_import", { path, kind: "Prop" });
  },
};

let lastEdit: Promise<void> = Promise.resolve();
let library: Promise<Record<LibraryId, LibraryEntry>> | undefined;
const images = new Map<LibraryId, Promise<Blob>>();

/** A library image as a Blob, fetched once per session. */
export function libraryImage(id: LibraryId) {
  let img = images.get(id);
  if (!img) {
    img = invoke<ArrayBuffer>("library_read", { id }).then((b) => new Blob([b], { type: "image/png" }));
    images.set(id, img);
  }
  return img;
}

/** Loads the current map into the mirror and keeps it in sync. Returns an unsubscribe function. */
export async function connect(mirror: MapMirror) {
  const offs = await Promise.all([
    listen<Command>("map:command", (e) => mirror.apply(e.payload)),
    listen<MapData>("map:snapshot", (e) => mirror.load(e.payload)),
    listen<LayerView>("map:layer-view", (e) => mirror.setView(e.payload)),
  ]);
  mirror.load(await invoke<MapData>("snapshot"));
  return () => offs.forEach((off) => off());
}
