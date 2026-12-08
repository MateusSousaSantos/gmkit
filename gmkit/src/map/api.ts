import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type { MapMirror } from "./mirror";
import type { ChunkCoord, Command, Edge, LayerView, LibraryEntry, LibraryId, MapData, Seg } from "./types";

/** Thin wrappers over the Tauri commands in src-tauri/src/lib.rs. */
export const api = {
  apply: (cmd: Command) => invoke<void>("apply", { cmd }),
  undo: () => invoke<void>("undo"),
  redo: () => invoke<void>("redo"),
  setLayerView: (view: LayerView) => invoke<void>("set_layer_view", { view }),
  save: (dir: string) => invoke<void>("save_map", { dir }),
  load: (dir: string) => invoke<void>("load_map", { dir }),
  blockingEdges: (min: ChunkCoord, max: ChunkCoord) => invoke<Edge[]>("blocking_edges", { min, max }),
  lightEdges: (min: ChunkCoord, max: ChunkCoord) => invoke<[ChunkCoord, Seg[]][]>("light_edges", { min, max }),
  libraryList: () => invoke<Record<LibraryId, LibraryEntry>>("library_list"),
  /** Library entries, fetched once per session (built-ins can't change while running). */
  library: () => (library ??= invoke<Record<LibraryId, LibraryEntry>>("library_list").catch(() => ({}) as Record<LibraryId, LibraryEntry>)),
  importAtlas: (path: string) => invoke<LibraryId>("library_import", { path, kind: "TerrainAtlas" }),
};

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
