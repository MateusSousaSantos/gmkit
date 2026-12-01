import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type { MapMirror } from "./mirror";
import type { Command, MapData } from "./types";

/** Thin wrappers over the Tauri commands in src-tauri/src/lib.rs. */
export const api = {
  apply: (cmd: Command) => invoke<void>("apply", { cmd }),
  undo: () => invoke<void>("undo"),
  redo: () => invoke<void>("redo"),
  save: (dir: string) => invoke<void>("save_map", { dir }),
  load: (dir: string) => invoke<void>("load_map", { dir }),
};

/** Loads the current map into the mirror and keeps it in sync. Returns an unsubscribe function. */
export async function connect(mirror: MapMirror) {
  const offs = await Promise.all([
    listen<Command>("map:command", (e) => mirror.apply(e.payload)),
    listen<MapData>("map:snapshot", (e) => mirror.load(e.payload)),
  ]);
  mirror.load(await invoke<MapData>("snapshot"));
  return () => offs.forEach((off) => off());
}
