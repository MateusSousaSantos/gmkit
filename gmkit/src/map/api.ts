import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type { MapMirror } from "./mirror";
import type { Area, AreaId, Board, Character, ChunkCoord, Command, Edge, Handout, LayerView, LibraryEntry, LibraryId, MapData, MapObject, Seg, SessionCardOf, SessionCommand, SkillType, SunShadows, TileCoord } from "./types";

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

/** A session (design/session.md), as Home and its own screen show it. */
export interface SessionEntry {
  dir: string;
  name: string;
  /** Last change to it or to one of its maps, ms since the Unix epoch. */
  saved: number;
  maps: SessionMap[];
}

/** A session's own copy of a map. */
export interface SessionMap extends MapEntry {
  /** Stays the same when the map is renamed, unlike `dir`. */
  id: number;
}

/** A session as its own screen shows it. */
export interface SessionData extends SessionEntry {
  characters: Character[];
  /** Its own; a map's are in its plan. */
  handouts: Handout[];
  board: Board<SessionCardOf>;
  /** What was prepared in each of `maps`, in the same order. */
  plans: MapPlan[];
}

export interface MapPlan {
  areas: Area[];
  /** Objects with a point part. */
  points: MapObject[];
  handouts: Handout[];
  board: Board;
}

/** Thin wrappers over the Tauri commands in src-tauri/src/lib.rs. */
export const api = {
  apply: (cmd: Command) => (lastEdit = invoke<void>("apply", { cmd })),
  /** Resolves once every edit sent so far was accepted or rejected. */
  settled: () => lastEdit.catch(() => {}),
  undo: () => invoke<void>("undo"),
  redo: () => invoke<void>("redo"),
  /** Empties the undo history: play and the other modes never undo each other's edits (design/play.md). */
  forgetHistory: () => invoke<void>("forget_history"),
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
  // Sessions (design/session.md).
  listSessions: () => invoke<SessionEntry[]>("list_sessions"),
  /** Makes an empty session; resolves to its folder. */
  newSession: (name: string) => invoke<string>("new_session", { name }),
  /** Opens it for its own screen; its undo history starts empty. */
  openSession: (dir: string) => invoke<SessionData>("open_session", { dir }),
  /** Applies edits to the open session as one step and saves it; resolves to what changed. */
  applySession: (commands: SessionCommand[]) => invoke<SessionCommand[]>("apply_session", { commands }),
  undoSession: () => invoke<SessionCommand[]>("undo_session"),
  redoSession: () => invoke<SessionCommand[]>("redo_session"),
  /** Copies a file into the open session as a handout of its own; resolves to its name there. */
  importSessionHandout: (path: string) => invoke<string>("import_session_handout", { path }),
  /** A handout of the open session (`map: null`) or of one of its maps. */
  readSessionHandout: (map: number | null, name: string) => invoke<ArrayBuffer>("read_session_handout", { map, name }).then((b) => new Blob([b])),
  openSessionHandout: (map: number | null, name: string) => invoke<void>("open_session_handout", { map, name }),
  /** Copies an image into the open session as a character's picture; resolves to its name there. */
  importSessionPicture: (path: string) => invoke<string>("import_session_picture", { path }),
  readSessionPicture: (name: string) => invoke<ArrayBuffer>("read_session_picture", { name }).then((b) => new Blob([b])),
  /** Resolves to the session's folder, which follows its name. */
  renameSession: (dir: string, name: string) => invoke<string>("rename_session", { dir, name }),
  /** Moves the session, with its copies of maps, to the OS trash. */
  deleteSession: (dir: string) => invoke<void>("delete_session", { dir }),
  /** Copies a map of the gallery into the session; resolves to its id there. */
  addSessionMap: (dir: string, map: string) => invoke<number>("add_session_map", { dir, map }),
  /** Moves the session's copy of a map to the OS trash. */
  removeSessionMap: (dir: string, id: number) => invoke<void>("remove_session_map", { dir, id }),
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
